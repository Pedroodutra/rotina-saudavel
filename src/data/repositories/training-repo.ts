import Dexie from 'dexie';
import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey } from '../../domain/xp';
import { closeTrainingOccurrence, initialQueueState, nextTrainingOccurrence } from '../../domain/training/queue';
import { validateSetLog } from '../../domain/training/sets';
import type {
  ExerciseDefinition,
  RestTimer,
  SetLog,
  TrainingOccurrence,
  TrainingOutcome,
  TrainingPlan,
  WorkoutSession,
} from '../../domain/training/types';
import { INITIAL_EXERCISES } from '../seed/exercises';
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
    await this.db.transaction('rw', this.db.exercises, async () => {
      const existing = await this.db.exercises.bulkGet(INITIAL_EXERCISES.map((e) => e.id));
      const missing = INITIAL_EXERCISES.filter((_, i) => existing[i] === undefined);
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
    const record = await this.db.restTimers
      .where('status')
      .equals('running')
      .filter((t) => t.sessionId === sessionId)
      .first();
    return record ? { startedAtUtc: record.startedAtUtc, endsAtUtc: record.endsAtUtc } : undefined;
  }

  private async inProgressSessionFor(occurrenceKey: string): Promise<WorkoutSession | undefined> {
    return this.db.workoutSessions
      .where('occurrenceKey')
      .equals(occurrenceKey)
      .filter((s) => s.status === 'in_progress')
      .first();
  }
}
