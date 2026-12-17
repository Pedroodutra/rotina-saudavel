import Dexie from 'dexie';
import type { RestTimerRecord, RotinaDB } from '../db';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey } from '../../domain/xp';
import {
  advanceCountOfKey,
  closeTrainingOccurrence,
  initialQueueState,
  nextTrainingOccurrence,
} from '../../domain/training/queue';
import { validateSetLog } from '../../domain/training/sets';
import { finishRest as finishRestClock, type RestClock } from '../../domain/training/rest';
import { carryoverTargets, cycleStartOf, extrasForDay } from '../../domain/training/session-progress';
import type {
  ExerciseDefinition,
  PlanExercise,
  RestTimer,
  TrainingCarryover,
  SetLog,
  TrainingOccurrence,
  TrainingOutcome,
  TrainingPlan,
  WorkoutSession,
} from '../../domain/training/types';
import { INITIAL_EXERCISES } from '../seed/exercises';
import { EXTENDED_EXERCISES } from '../seed/exercises-extended';
import { XpRepository } from './xp-repo';

export class TrainingRepository {
  private readonly xp: XpRepository;

  constructor(private readonly db: RotinaDB) {
    this.xp = new XpRepository(db);
  }

  /**
   * Insere os exercícios do catálogo inicial (src/data/seed/exercises.ts) que ainda
   * não existem. Nunca sobrescreve: um exercício do catálogo arquivado pela pessoa
   * continua arquivado, e exercícios próprios não são tocados.
   */
  async ensureCatalog(): Promise<void> {
    await this.seedMissing(INITIAL_EXERCISES);
  }

  /**
   * H19: catálogo inicial + ampliado (`EXTENDED_EXERCISES`), pelo mesmo mecanismo
   * de ids estáveis. `ensureCatalog` continua semeando só os 12 iniciais (testes
   * antigos fixam isso); a casca chama esta ao abrir o app.
   */
  async ensureFullCatalog(): Promise<void> {
    await this.seedMissing([...INITIAL_EXERCISES, ...EXTENDED_EXERCISES]);
  }

  /** Grava só os ids que ainda não existem: nunca sobrescreve, desarquiva nem apaga. */
  private async seedMissing(catalog: readonly ExerciseDefinition[]): Promise<void> {
    await this.db.transaction('rw', this.db.exercises, async () => {
      const existing = await this.db.exercises.bulkGet(catalog.map((e) => e.id));
      const missing = catalog.filter((_, i) => existing[i] === undefined);
      if (missing.length > 0) await this.db.exercises.bulkAdd(missing.map((e) => ({ ...e })));
    });
  }

  /** Todos os exercícios (inclui arquivados; a tela decide o que mostrar), por nome. */
  async listExercises(): Promise<ExerciseDefinition[]> {
    return this.db.exercises.orderBy('name').toArray();
  }

  async saveExercise(exercise: ExerciseDefinition): Promise<void> {
    await this.db.exercises.put(exercise);
  }

  async getActivePlan(): Promise<TrainingPlan | undefined> {
    // `isActive` é boolean, que o IndexedDB não indexa: filtra em memória (poucos planos).
    return this.db.trainingPlans.filter((p) => p.isActive).first();
  }

  /**
   * Salva o plano (edição incrementa `revision`) e cria o estado da fila se for novo.
   * Salvar um plano ativo desativa os demais (só um plano ativo). Editar não reinicia a fila.
   */
  async savePlan(plan: TrainingPlan): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.trainingPlans, db.trainingQueue, async () => {
      const previous = await db.trainingPlans.get(plan.id);
      const revision = previous ? previous.revision + 1 : plan.revision;
      if (plan.isActive) {
        await db.trainingPlans
          .filter((p) => p.isActive && p.id !== plan.id)
          .modify({ isActive: false });
      }
      await db.trainingPlans.put({ ...plan, revision });
      if (!(await db.trainingQueue.get(plan.id))) {
        await db.trainingQueue.add(initialQueueState(plan));
      }
    });
  }

  async nextOccurrence(today: LocalDate): Promise<TrainingOccurrence | null> {
    const { db } = this;
    return db.transaction('r', db.trainingPlans, db.trainingQueue, async () => {
      const plan = await this.getActivePlan();
      if (!plan) return null;
      const state = (await db.trainingQueue.get(plan.id)) ?? initialQueueState(plan);
      return nextTrainingOccurrence(plan, state, today);
    });
  }

  /** Inicia a sessão da ocorrência; se já houver uma em andamento (duplo toque), devolve essa. */
  async startSession(occurrence: TrainingOccurrence, nowUtc: IsoUtc): Promise<WorkoutSession> {
    const { db } = this;
    return db.transaction('rw', db.trainingPlans, db.workoutSessions, async () => {
      const current = await this.inProgressSessionFor(occurrence.occurrenceKey);
      if (current) return current;
      const plan = await db.trainingPlans.get(occurrence.planId);
      if (!plan) throw new Error(`Plano de treino não encontrado: ${occurrence.planId}`);
      const session: WorkoutSession = {
        id: crypto.randomUUID(),
        planId: plan.id,
        planRevisionSnapshot: plan.revision,
        dayId: occurrence.dayId,
        dayLabelSnapshot: occurrence.dayLabel,
        occurrenceKey: occurrence.occurrenceKey,
        status: 'in_progress',
        startedAtUtc: nowUtc,
      };
      await db.workoutSessions.add(session);
      return session;
    });
  }

  /** Descarta uma sessão em andamento. Não avança a fila: a ocorrência continua pendente. */
  async discardSession(sessionId: string, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.workoutSessions, async () => {
      const session = await db.workoutSessions.get(sessionId);
      if (session?.status !== 'in_progress') return;
      await db.workoutSessions.update(sessionId, { status: 'discarded', endedAtUtc: nowUtc });
    });
  }

  async addSet(set: Omit<SetLog, 'id'>): Promise<SetLog> {
    const log: SetLog = { ...set, id: crypto.randomUUID() };
    const result = validateSetLog(log);
    if (!result.ok) throw new Error(`Série inválida: ${result.errors.join(' ')}`);
    await this.db.setLogs.add(log);
    return log;
  }

  /**
   * Conclui ou pula: fecha a sessão, avança a fila e (só se concluída) lança os
   * 40 XP numa única transação — tudo ou nada (H13, D4).
   * Repetir com a mesma `occurrenceKey` não avança de novo nem duplica o XP.
   */
  async closeOccurrence(occurrenceKey: string, outcome: TrainingOutcome, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction(
      'rw',
      [db.trainingPlans, db.trainingQueue, db.workoutSessions, db.xpLedger, db.profile],
      async () => {
        const plan = await this.getActivePlan();
        if (!plan) return;
        const state = (await db.trainingQueue.get(plan.id)) ?? initialQueueState(plan);
        const advanced = closeTrainingOccurrence(plan, state, occurrenceKey, outcome);
        // Chave antiga, de outro plano ou já fechada (duplo toque): o domínio não avança.
        const day = plan.days[state.nextDayIndex % plan.days.length];
        if (advanced === state || !day) return;

        const session = await this.inProgressSessionFor(occurrenceKey);
        let sessionId: string;
        if (session) {
          sessionId = session.id;
          await db.workoutSessions.update(session.id, { status: outcome, endedAtUtc: nowUtc });
        } else {
          sessionId = crypto.randomUUID();
          await db.workoutSessions.add({
            id: sessionId,
            planId: plan.id,
            planRevisionSnapshot: plan.revision,
            dayId: day.id,
            dayLabelSnapshot: day.label,
            occurrenceKey,
            status: outcome,
            startedAtUtc: nowUtc,
            endedAtUtc: nowUtc,
          });
        }
        await db.trainingQueue.put(advanced);

        if (outcome === 'completed') {
          const timeZoneId = (await db.profile.get('singleton'))?.timeZoneId ?? deviceTimeZone();
          await this.xp.award(
            {
              rewardKey: trainingRewardKey(occurrenceKey),
              module: 'training',
              activityRefId: plan.id,
              sourceRef: sessionId,
              localDate: utcToLocalDate(nowUtc, timeZoneId),
              xpAmount: TRAINING_COMPLETED_XP,
              ruleId: XP_RULES_VERSION,
            },
            nowUtc,
          );
        }
      },
    );
  }

  /**
   * Exclui a sessão (com as séries e timers dela) e, se ela foi a premiada, estorna
   * o XP — na mesma transação (H13). Excluir de novo não faz nada.
   */
  async deleteSession(sessionId: string, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.workoutSessions, db.setLogs, db.restTimers, db.xpLedger], async () => {
      const session = await db.workoutSessions.get(sessionId);
      if (!session) return;
      const rewardKey = trainingRewardKey(session.occurrenceKey);
      const award = await db.xpLedger.where('awardKey').equals(rewardKey).first();
      if (award?.sourceRef === sessionId) await this.xp.reverse(rewardKey, nowUtc);
      await db.setLogs.where('sessionId').equals(sessionId).delete();
      await db.restTimers.where('sessionId').equals(sessionId).delete();
      await db.workoutSessions.delete(sessionId);
    });
  }

  /** Séries do exercício, mais recentes primeiro, no máximo `limit`. */
  async historyFor(exerciseId: string, limit: number): Promise<SetLog[]> {
    return this.db.setLogs
      .where('[exerciseId+loggedAtUtc]')
      .between([exerciseId, Dexie.minKey], [exerciseId, Dexie.maxKey])
      .reverse()
      .limit(limit)
      .toArray();
  }

  /** Persiste início/fim absolutos; um timer novo cancela o que estiver em andamento. */
  async startRestTimer(sessionId: string, timer: RestTimer): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.restTimers, async () => {
      await db.restTimers.where('status').equals('running').modify({ status: 'canceled' });
      await db.restTimers.add({
        id: crypto.randomUUID(),
        sessionId,
        startedAtUtc: timer.startedAtUtc,
        endsAtUtc: timer.endsAtUtc,
        status: 'running',
      });
    });
  }

  async getRunningRestTimer(): Promise<RestTimer | undefined> {
    const record = await this.db.restTimers.where('status').equals('running').first();
    return record ? { startedAtUtc: record.startedAtUtc, endsAtUtc: record.endsAtUtc } : undefined;
  }

  /** Sessão em andamento da ocorrência (para retomar ao voltar à tela), se houver. */
  async getInProgressSession(occurrenceKey: string): Promise<WorkoutSession | undefined> {
    return this.inProgressSessionFor(occurrenceKey);
  }

  /** Timer de descanso em andamento de uma sessão específica (ignora timers de outras sessões). */
  async getRunningRestTimerFor(sessionId: string): Promise<RestTimer | undefined> {
    const record = await this.runningRestRecordFor(sessionId);
    return record ? { startedAtUtc: record.startedAtUtc, endsAtUtc: record.endsAtUtc } : undefined;
  }

  // ---- corte 3: execução na academia (H20) ----------------------------------

  /**
   * Descanso depois de uma série: grava o `RestClock` no registro de `restTimers`
   * (campos novos opcionais) e, na 1ª série da sessão, `sessionRestSeconds`.
   * Mantém `startedAtUtc`/`endsAtUtc` coerentes, porque `getRunningRestTimer` (antigo) os lê.
   * Como `startRestTimer`, um descanso novo cancela o que estiver em andamento.
   */
  async startRestAfterSet(sessionId: string, setLogId: string, clock: RestClock, setAsSessionDefault: boolean): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.restTimers, db.workoutSessions, async () => {
      await db.restTimers.where('status').equals('running').modify({ status: 'canceled' });
      await db.restTimers.add({
        id: crypto.randomUUID(),
        sessionId,
        setLogId,
        status: 'running',
        clock,
        ...restTimerOf(clock),
      });
      if (setAsSessionDefault) await db.workoutSessions.update(sessionId, { sessionRestSeconds: clock.plannedSeconds });
    });
  }

  /** Pausar, retomar, "+30 s" ou reiniciar: grava o novo estado do relógio em andamento. */
  async updateRunningRest(sessionId: string, clock: RestClock): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.restTimers, async () => {
      const record = await this.runningRestRecordFor(sessionId);
      // Sem descanso em andamento (já encerrado, por exemplo): nada a atualizar.
      if (!record) return;
      await db.restTimers.update(record.id, { clock, ...restTimerOf(clock) });
    });
  }

  /** Relógio em andamento da sessão (com pausas e acréscimos), se houver. */
  async getRunningRestClock(sessionId: string): Promise<RestClock | undefined> {
    return (await this.runningRestRecordFor(sessionId))?.clock;
  }

  /** Encerra o descanso e grava planejado/real/acréscimos na série que o originou. */
  async finishRest(sessionId: string, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.restTimers, db.setLogs, async () => {
      const record = await this.runningRestRecordFor(sessionId);
      if (!record) return;
      if (!record.clock) {
        // Timer antigo (`startRestTimer`), sem relógio: só encerra.
        await db.restTimers.update(record.id, { status: 'completed' });
        return;
      }
      const { clock, summary } = finishRestClock(record.clock, nowUtc);
      await db.restTimers.update(record.id, { status: 'completed', clock });
      if (record.setLogId !== undefined) {
        await db.setLogs.update(record.setLogId, {
          restPlannedSeconds: summary.plannedSeconds,
          restActualSeconds: summary.actualSeconds,
          restAddedSeconds: summary.addedSeconds,
        });
      }
    });
  }

  /**
   * "Passar para outro treino deste ciclo": grava as escolhas (ignora "não passar").
   * Só aceita um treino que ainda vem neste ciclo, depois da origem, e que não tenha o
   * mesmo exercício (senão as séries contariam duas vezes). Tudo ou nada: uma escolha
   * inválida rejeita todas. Repetir (duplo toque) devolve o que já foi gravado.
   */
  async saveCarryovers(
    fromSessionId: string,
    choices: ReadonlyArray<{ exercise: PlanExercise; toDayId: string }>,
    nowUtc: IsoUtc,
  ): Promise<TrainingCarryover[]> {
    const { db } = this;
    return db.transaction('rw', [db.workoutSessions, db.trainingPlans, db.trainingQueue, db.trainingCarryovers], async () => {
      const session = await db.workoutSessions.get(fromSessionId);
      if (!session) throw new Error(`Sessão de treino não encontrada: ${fromSessionId}`);
      if (choices.length === 0) return [];
      const plan = await db.trainingPlans.get(session.planId);
      if (!plan) throw new Error(`Plano de treino não encontrado: ${session.planId}`);
      const fromDayIndex = plan.days.findIndex((d) => d.id === session.dayId);
      const advanceCount = advanceCountOfKey(session.occurrenceKey);
      if (fromDayIndex < 0 || advanceCount === undefined) {
        throw new Error('O treino de origem não pertence mais ao plano.');
      }
      const state = (await db.trainingQueue.get(plan.id)) ?? initialQueueState(plan);
      const cycleStartAdvance = cycleStartOf(state, plan, advanceCount);
      const targets = carryoverTargets(plan, fromDayIndex);

      const seen = new Set<string>();
      for (const { exercise, toDayId } of choices) {
        if (seen.has(exercise.exerciseId)) throw new Error(`Exercício escolhido duas vezes: ${exercise.exerciseId}`);
        seen.add(exercise.exerciseId);
        const target = targets.find((d) => d.id === toDayId);
        if (!target) throw new Error(`Destino fora deste ciclo ou inexistente: ${toDayId}`);
        if (target.exercises.some((e) => e.exerciseId === exercise.exerciseId)) {
          throw new Error(`O treino ${target.label} já tem o exercício ${exercise.exerciseId}.`);
        }
      }

      const existing = await db.trainingCarryovers.where('fromSessionId').equals(fromSessionId).toArray();
      const result: TrainingCarryover[] = [];
      const toAdd: TrainingCarryover[] = [];
      for (const { exercise, toDayId } of choices) {
        const saved = existing.find((c) => c.exerciseId === exercise.exerciseId);
        if (saved) {
          result.push(saved);
          continue;
        }
        const carryover: TrainingCarryover = {
          id: crypto.randomUUID(),
          planId: plan.id,
          cycleStartAdvance,
          fromSessionId,
          fromDayId: session.dayId,
          toDayId,
          exerciseId: exercise.exerciseId,
          planned: { ...exercise },
          status: 'pending',
          createdAtUtc: nowUtc,
        };
        toAdd.push(carryover);
        result.push(carryover);
      }
      if (toAdd.length > 0) await db.trainingCarryovers.bulkAdd(toAdd);
      return result;
    });
  }

  /**
   * Extras pendentes da ocorrência (só do ciclo atual). Um extra cujo exercício já
   * está no treino de destino (plano editado depois) não aparece.
   */
  async extrasFor(occurrence: TrainingOccurrence): Promise<TrainingCarryover[]> {
    const { db } = this;
    return db.transaction('r', [db.trainingPlans, db.trainingQueue, db.trainingCarryovers], async () => {
      const plan = await db.trainingPlans.get(occurrence.planId);
      const advanceCount = advanceCountOfKey(occurrence.occurrenceKey);
      if (!plan || advanceCount === undefined) return [];
      const day = plan.days.find((d) => d.id === occurrence.dayId);
      if (!day) return [];
      const state = (await db.trainingQueue.get(plan.id)) ?? initialQueueState(plan);
      const cycleStartAdvance = cycleStartOf(state, plan, advanceCount);
      const ofCycle = await db.trainingCarryovers
        .where('[planId+cycleStartAdvance]')
        .equals([plan.id, cycleStartAdvance])
        .toArray();
      const inDay = new Set(day.exercises.map((e) => e.exerciseId));
      return extrasForDay(ofCycle, day.id, cycleStartAdvance).filter((c) => !inDay.has(c.exerciseId));
    });
  }

  private async runningRestRecordFor(sessionId: string): Promise<RestTimerRecord | undefined> {
    return this.db.restTimers
      .where('status')
      .equals('running')
      .filter((t) => t.sessionId === sessionId)
      .first();
  }

  private async inProgressSessionFor(occurrenceKey: string): Promise<WorkoutSession | undefined> {
    return this.db.workoutSessions
      .where('occurrenceKey')
      .equals(occurrenceKey)
      .filter((s) => s.status === 'in_progress')
      .first();
  }
}

/**
 * Início e fim absolutos do relógio, como o timer antigo os lê: fim = início +
 * planejado + acréscimos + pausas já fechadas (a pausa aberta não tem fim ainda).
 */
function restTimerOf(clock: RestClock): RestTimer {
  const startMs = Date.parse(clock.startedAtUtc);
  const closedPausesMs = clock.pauses.reduce(
    (sum, p) => (p.endedAtUtc === undefined ? sum : sum + Math.max(0, Date.parse(p.endedAtUtc) - Date.parse(p.startedAtUtc))),
    0,
  );
  const endsMs = startMs + (clock.plannedSeconds + clock.addedSeconds) * 1000 + closedPausesMs;
  return { startedAtUtc: clock.startedAtUtc, endsAtUtc: new Date(endsMs).toISOString() };
}
