import type { EnergyProfileRecord, ProfileRecord, RotinaDB, WeightLogRecord } from '../db';
import type { FieldCipher } from '../field-cipher';
import { openJson, sealJson } from '../sealed';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import {
  assertTimeZone,
  dayNumberToLocalDate,
  deviceTimeZone,
  isLocalDate,
  localDateToDayNumber,
  utcToLocalDate,
} from '../../domain/time';
import {
  dailyBalance,
  ENERGY_CONSENT_VERSION,
  isWeightCondition,
  estimateDay,
  profileAt,
  trainingSessionEnergy,
  validateEnergyProfile,
  weightAt,
  type DailyBalance,
  type DailyEnergyEstimate,
  type EnergyProfile,
  type SetForEnergy,
  type TrainingIntensity,
  type TrainingSessionEnergy,
  type WeightCondition,
  type WeightLog,
} from '../../domain/energy';
import { CALIBRATION_WINDOW_DAYS, calibrate, type CalibrationDay, type CalibrationResult } from '../../domain/energy-calibration';
import { totalsByDate } from '../../domain/nutrition';
import type { ExerciseDefinition, SetLog, TrainingPlan, WorkoutSession } from '../../domain/training/types';
import { validateMeasuresDraft, type MeasuresDraft } from '../../domain/setup';
import type { ConsentRepository } from './consent-repo';

const PROFILE_ID: ProfileRecord['id'] = 'singleton';
/** Intensidade do treino quando o cadastro inicial grava o perfil (a mesma padrão da tela de Balanço). */
const DEFAULT_TRAINING_INTENSITY: TrainingIntensity = 'moderate';

/** Gasto de um treino CONCLUÍDO do dia, por segmentos (D-E1). */
export interface EnergyTraining {
  sessionId: string;
  energy: TrainingSessionEnergy;
}

/**
 * Detalhamento de um treino CONCLUÍDO em dia sem peso vigente: sem peso não há
 * kcal, mas trabalho, descanso e volume independem dele.
 */
export interface EnergyTrainingBreakdown {
  sessionId: string;
  workSeconds: number;
  restSeconds: number;
  /** Σ carga × repetições das séries de trabalho, em gramas·rep. */
  volumeGramReps: number;
}

/** Um dia do histórico de 7/30 dias (H15). */
export interface EnergyDay {
  localDate: LocalDate;
  /** kcal informadas; ausente = nenhuma refeição registrada no dia. */
  intakeKcal?: number;
  /** Marca explícita de "dia completo" em `nutritionDays` (D-E3). Sem marca = false. */
  intakeComplete: boolean;
  estimate: DailyEnergyEstimate;
  balance: DailyBalance;
  /** Peso registrado NAQUELE dia (para o gráfico), se houver; vários no dia = o último. */
  weightKg?: number;
  /**
   * Treinos concluídos cujo início cai neste dia local, do mais cedo ao mais tarde.
   * Vazio quando não há peso vigente (sem peso não há kcal): ver `trainingsWithoutKcal`.
   */
  trainings: EnergyTraining[];
  /**
   * Só em dia sem peso vigente e com treino concluído: o detalhamento (trabalho,
   * descanso, volume) dos treinos do dia, na mesma ordem, sem kcal.
   */
  trainingsWithoutKcal?: EnergyTrainingBreakdown[];
}

/** O que vai cifrado no `payloadEnc` do perfil. */
type ProfilePayload = Omit<EnergyProfile, 'id' | 'effectiveFrom' | 'createdAtUtc'>;

/** Copia só os campos informados (nada de `undefined` dentro do blob nem no objeto devolvido). */
function toPayload(profile: ProfilePayload): ProfilePayload {
  const payload: ProfilePayload = { trainingIntensity: profile.trainingIntensity };
  if (profile.heightCm !== undefined) payload.heightCm = profile.heightCm;
  if (profile.birthYear !== undefined) payload.birthYear = profile.birthYear;
  if (profile.sex !== undefined) payload.sex = profile.sex;
  if (profile.activityLevel !== undefined) payload.activityLevel = profile.activityLevel;
  return payload;
}

/**
 * e1RM pela fórmula de Epley: `carga × (1 + reps / 30)`. Escolhida por ser a mais
 * usada e simples; só entra para decidir se uma série é vigorosa (≥ 80% do melhor).
 */
function epleyE1rmGrams(loadGrams: number, reps: number): number {
  return loadGrams * (1 + reps / 30);
}

/** Tudo o que o cálculo de um intervalo de dias precisa, lido e decifrado uma vez. */
interface DayContext {
  profiles: EnergyProfile[];
  weights: WeightLog[];
  intakeKcalByDate: Map<LocalDate, number>;
  completeByDate: Map<LocalDate, boolean>;
  /** Sessões concluídas com o dia local do início, em ordem de início. */
  sessions: { session: WorkoutSession; localDate: LocalDate; sets: SetLog[] }[];
  secondsPerRep: Record<string, number | undefined>;
  plans: Map<string, TrainingPlan>;
}

/**
 * Medidas pessoais e estimativa energética (H15). Peso e medidas cifrados.
 * Lê refeições, marcas de dia completo e treinos concluídos para montar o dia;
 * não grava estimativas (são recalculadas, sempre com `modelVersion`).
 * Regra: nada de WebCrypto (`sealJson`/`openJson`) dentro de transação Dexie.
 */
export class EnergyRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
    private readonly consent: ConsentRepository,
  ) {}

  /** Grava o consentimento e liga o flag na mesma transação. */
  async enable(nowUtc: IsoUtc): Promise<void> {
    await this.db.transaction('rw', this.db.profile, this.db.consentRecords, async () => {
      await this.consent.grant('energy', ENERGY_CONSENT_VERSION, nowUtc);
      const updated = await this.db.profile.update(PROFILE_ID, { energyEnabled: true });
      if (updated === 0) throw new Error('Perfil inexistente: confirme a maioridade antes de ligar o Balanço.');
    });
  }

  /**
   * H17 "Ligar o Balanço" no cadastro inicial: cifra medidas e peso ANTES (fora da
   * transação) e depois grava consentimento + flag + perfil + peso numa única
   * transação. Campos pulados ficam ausentes (`missing` mostra o que falta).
   */
  async enableWithMeasures(draft: MeasuresDraft, nowUtc: IsoUtc, timeZoneId: TimeZoneId): Promise<void> {
    assertTimeZone(timeZoneId);
    const today = utcToLocalDate(nowUtc, timeZoneId);
    const check = validateMeasuresDraft(draft, Number(today.slice(0, 4)));
    if (!check.ok) throw new Error(check.errors.join(' '));

    const { weightGrams, ...measures } = draft;
    const payload = toPayload({ ...measures, trainingIntensity: DEFAULT_TRAINING_INTENSITY });
    // Tudo pulado ⇒ nenhum perfil (só a intensidade padrão não é medida da pessoa).
    const hasProfile = Object.keys(payload).length > 1;

    // WebCrypto aqui, antes da transação (aguardar a cifra dentro dela a encerraria).
    const profileRecord: EnergyProfileRecord | undefined = hasProfile
      ? { id: crypto.randomUUID(), effectiveFrom: today, createdAtUtc: nowUtc, payloadEnc: await sealJson(this.cipher, payload) }
      : undefined;
    let weightRecord: WeightLogRecord | undefined;
    if (weightGrams !== undefined) {
      weightRecord = {
        id: crypto.randomUUID(),
        recordedAtUtc: nowUtc,
        localDate: today,
        timeZoneId,
        createdAtUtc: nowUtc,
        weightGramsEnc: await sealJson(this.cipher, weightGrams),
      };
    }

    await this.db.transaction(
      'rw',
      [this.db.profile, this.db.consentRecords, this.db.energyProfiles, this.db.weightLogs],
      async () => {
        const updated = await this.db.profile.update(PROFILE_ID, { energyEnabled: true });
        if (updated === 0) throw new Error('Perfil inexistente: confirme a maioridade antes de ligar o Balanço.');
        await this.consent.grant('energy', ENERGY_CONSENT_VERSION, nowUtc);
        if (profileRecord) await this.db.energyProfiles.add(profileRecord);
        if (weightRecord) await this.db.weightLogs.add(weightRecord);
      },
    );
  }

  /** Só esconde a área: pesos, medidas e consentimento continuam gravados. */
  async disable(): Promise<void> {
    await this.db.profile.update(PROFILE_ID, { energyEnabled: false });
  }

  /** Ligado = flag no perfil **e** consentimento vigente na versão atual do texto. */
  async isEnabled(): Promise<boolean> {
    const profile = await this.db.profile.get(PROFILE_ID);
    if (profile?.energyEnabled !== true) return false;
    return this.consent.isActive('energy', ENERGY_CONSENT_VERSION);
  }

  /** `condition` (H24) fica em claro, ao lado da data; o peso é cifrado. */
  async addWeight(
    weightGrams: number,
    recordedAtUtc: IsoUtc,
    timeZoneId: TimeZoneId,
    condition?: WeightCondition,
  ): Promise<WeightLog> {
    if (!Number.isInteger(weightGrams) || weightGrams <= 0) {
      throw new Error('Peso inválido: informe um número inteiro de gramas maior que zero.');
    }
    if (condition !== undefined && !isWeightCondition(condition)) {
      throw new Error('Condição da pesagem inválida (use em jejum, depois do treino ou outro horário).');
    }
    assertTimeZone(timeZoneId);
    await this.assertEnabled();

    const log: WeightLog = {
      id: crypto.randomUUID(),
      weightGrams,
      recordedAtUtc,
      localDate: utcToLocalDate(recordedAtUtc, timeZoneId),
      timeZoneId,
      createdAtUtc: new Date().toISOString(),
    };
    if (condition !== undefined) log.condition = condition;
    const weightGramsEnc = await sealJson(this.cipher, weightGrams);
    const { weightGrams: _plain, ...rest } = log;
    const record: WeightLogRecord = { ...rest, weightGramsEnc };
    await this.db.weightLogs.add(record);
    return log;
  }

  async removeWeight(id: string): Promise<void> {
    await this.db.weightLogs.delete(id);
  }

  /** Em ordem cronológica de registro. */
  async listWeights(): Promise<WeightLog[]> {
    return this.openWeights(await this.db.weightLogs.orderBy('recordedAtUtc').toArray());
  }

  /** Grava uma nova linha do histórico de perfil valendo a partir de `effectiveFrom`. */
  async saveProfile(profile: Omit<EnergyProfile, 'id' | 'createdAtUtc'>, nowUtc: IsoUtc): Promise<EnergyProfile> {
    if (!isLocalDate(profile.effectiveFrom)) throw new Error('Data de início do perfil inválida.');
    const id = crypto.randomUUID();
    const payload = toPayload(profile);
    // Mesma regra da importação de backup; campos opcionais ausentes são aceitos.
    const check = validateEnergyProfile({ id, effectiveFrom: profile.effectiveFrom, ...payload, createdAtUtc: nowUtc });
    if (!check.ok) throw new Error(check.errors.join(' '));
    await this.assertEnabled();

    const record: EnergyProfileRecord = {
      id,
      effectiveFrom: profile.effectiveFrom,
      createdAtUtc: nowUtc,
      payloadEnc: await sealJson(this.cipher, payload),
    };
    await this.db.energyProfiles.add(record);
    return { id: record.id, effectiveFrom: record.effectiveFrom, ...payload, createdAtUtc: nowUtc };
  }

  async currentProfile(today: LocalDate): Promise<EnergyProfile | undefined> {
    return profileAt(await this.listProfiles(), today);
  }

  async day(date: LocalDate): Promise<EnergyDay> {
    const [day] = await this.range(date, date);
    if (!day) throw new Error('Data inválida.');
    return day;
  }

  /** Os `days` dias terminando em `today` (7 ou 30), do mais antigo ao mais novo. */
  async history(today: LocalDate, days: 7 | 30): Promise<EnergyDay[]> {
    return this.range(dayNumberToLocalDate(localDateToDayNumber(today) - (days - 1)), today);
  }

  /**
   * Calibração adaptativa (D-E2/D-E4): `calibrate()` sobre os 28 dias que terminam
   * em `today`. `formulaKcal` = ponto médio do gasto da fórmula sempre que o perfil
   * permite calcular (mesmo em dia não marcado como completo). O perfil conta como
   * completo quando o perfil vigente em algum dia da janela tem altura, ano de
   * nascimento, sexo e nível de atividade — independente de haver pesagem.
   */
  async calibration(today: LocalDate): Promise<CalibrationResult> {
    if (!isLocalDate(today)) throw new Error('Data inválida.');
    const from = dayNumberToLocalDate(localDateToDayNumber(today) - (CALIBRATION_WINDOW_DAYS - 1));
    const ctx = await this.loadContext(from, today);
    let profileComplete = false;
    for (let n = localDateToDayNumber(from); n <= localDateToDayNumber(today) && !profileComplete; n++) {
      profileComplete = isProfileComplete(profileAt(ctx.profiles, dayNumberToLocalDate(n)));
    }
    const days = this.computeRange(ctx, from, today).map((d): CalibrationDay => {
      const day: CalibrationDay = { date: d.localDate, complete: d.intakeComplete };
      if (d.intakeKcal !== undefined) day.intakeKcal = d.intakeKcal;
      if (d.estimate.ok) day.formulaKcal = (d.estimate.expenditure.min + d.estimate.expenditure.max) / 2;
      if (d.weightKg !== undefined) {
        day.weightKg = d.weightKg;
        // A pesagem do dia em `computeDay` é a vigente (a última); a condição é a dela.
        const condition = weightAt(ctx.weights, d.localDate)?.condition;
        if (condition !== undefined) day.weightCondition = condition;
      }
      return day;
    });
    return calibrate(days, today, { profileComplete });
  }

  // ---- internos -----------------------------------------------------------------

  private async assertEnabled(): Promise<void> {
    if (!(await this.isEnabled())) throw new Error('O Balanço está desligado: ligue-o antes de registrar.');
  }

  private async listProfiles(): Promise<EnergyProfile[]> {
    return this.openProfiles(await this.db.energyProfiles.toArray());
  }

  private openProfiles(records: readonly EnergyProfileRecord[]): Promise<EnergyProfile[]> {
    return Promise.all(
      records.map(async (r): Promise<EnergyProfile> => ({
        id: r.id,
        effectiveFrom: r.effectiveFrom,
        ...toPayload(await openJson<ProfilePayload>(this.cipher, r.payloadEnc)),
        createdAtUtc: r.createdAtUtc,
      })),
    );
  }

  private openWeights(records: readonly WeightLogRecord[]): Promise<WeightLog[]> {
    return Promise.all(
      records.map(async ({ weightGramsEnc, ...rest }): Promise<WeightLog> => ({
        ...rest,
        weightGrams: await openJson<number>(this.cipher, weightGramsEnc),
      })),
    );
  }

  /** Dias [from, to] calculados a partir de uma única leitura do banco. */
  private async range(from: LocalDate, to: LocalDate): Promise<EnergyDay[]> {
    if (!isLocalDate(from) || !isLocalDate(to)) throw new Error('Data inválida.');
    return this.computeRange(await this.loadContext(from, to), from, to);
  }

  private computeRange(ctx: DayContext, from: LocalDate, to: LocalDate): EnergyDay[] {
    const out: EnergyDay[] = [];
    for (let n = localDateToDayNumber(from); n <= localDateToDayNumber(to); n++) {
      out.push(this.computeDay(ctx, dayNumberToLocalDate(n)));
    }
    return out;
  }

  private async loadContext(from: LocalDate, to: LocalDate): Promise<DayContext> {
    // Leituras em claro numa transação só leitura; a decifração vem depois, fora dela.
    const raw = await this.db.transaction(
      'r',
      [
        this.db.profile,
        this.db.energyProfiles,
        this.db.weightLogs,
        this.db.mealRecords,
        this.db.mealItems,
        this.db.nutritionDays,
        this.db.workoutSessions,
        this.db.setLogs,
        this.db.exercises,
        this.db.trainingPlans,
      ],
      async () => {
        const meals = await this.db.mealRecords.where('localDate').between(from, to, true, true).toArray();
        const items = meals.length
          ? await this.db.mealItems.where('mealRecordId').anyOf(meals.map((m) => m.id)).toArray()
          : [];
        const sessions = await this.db.workoutSessions.where('status').equals('completed').toArray();
        const sets = sessions.length
          ? await this.db.setLogs.where('sessionId').anyOf(sessions.map((s) => s.id)).toArray()
          : [];
        return {
          profile: await this.db.profile.get(PROFILE_ID),
          energyProfiles: await this.db.energyProfiles.toArray(),
          weightLogs: await this.db.weightLogs.toArray(),
          totals: totalsByDate(meals, items),
          nutritionDays: await this.db.nutritionDays.where('localDate').between(from, to, true, true).toArray(),
          sessions,
          sets,
          exercises: await this.db.exercises.toArray(),
          plans: await this.db.trainingPlans.toArray(),
        };
      },
    );

    const profiles = await this.openProfiles(raw.energyProfiles);
    const weights = await this.openWeights(raw.weightLogs);

    const timeZoneId = raw.profile?.timeZoneId ?? deviceTimeZone();
    const setsBySession = new Map<string, SetLog[]>();
    for (const set of raw.sets) {
      const list = setsBySession.get(set.sessionId) ?? [];
      list.push(set);
      setsBySession.set(set.sessionId, list);
    }
    const sessions = raw.sessions
      .map((session) => ({
        session,
        localDate: utcToLocalDate(session.startedAtUtc, timeZoneId),
        sets: setsBySession.get(session.id) ?? [],
      }))
      .sort((a, b) => (a.session.startedAtUtc < b.session.startedAtUtc ? -1 : a.session.startedAtUtc > b.session.startedAtUtc ? 1 : 0));

    return {
      profiles,
      weights,
      intakeKcalByDate: new Map(
        Object.entries(raw.totals).map(([date, n]): [LocalDate, number] => [date, n.energyMilliKcal / 1000]),
      ),
      completeByDate: new Map(raw.nutritionDays.map((d): [LocalDate, boolean] => [d.localDate, d.complete])),
      sessions,
      secondsPerRep: Object.fromEntries(raw.exercises.map((e: ExerciseDefinition) => [e.id, e.secondsPerRep])),
      plans: new Map(raw.plans.map((p) => [p.id, p])),
    };
  }

  private computeDay(ctx: DayContext, date: LocalDate): EnergyDay {
    const profile = profileAt(ctx.profiles, date);
    const current = weightAt(ctx.weights, date);
    const weighedToday = current?.localDate === date ? current : undefined;
    const intakeKcal = ctx.intakeKcalByDate.get(date);

    const trainings: EnergyTraining[] = [];
    const trainingsWithoutKcal: EnergyTrainingBreakdown[] = [];
    const todays = ctx.sessions.filter((s) => s.localDate === date);
    if (todays.length > 0) {
      const bestE1rm = this.bestE1rmUntil(ctx, date);
      for (const { session, sets } of todays) {
        const energy = trainingSessionEnergy({
          sets: sets.map(toSetForEnergy),
          secondsPerRepByExercise: ctx.secondsPerRep,
          plannedRestSecondsByExercise: plannedRest(ctx.plans.get(session.planId), session.dayId),
          bestE1rmGramsByExercise: bestE1rm,
          // Sem peso vigente, as kcal são descartadas; trabalho, descanso e volume não dependem do peso.
          weightKg: current ? current.weightGrams / 1000 : 1,
        });
        if (current) {
          trainings.push({ sessionId: session.id, energy });
        } else {
          const { workSeconds, restSeconds, volumeGramReps } = energy;
          trainingsWithoutKcal.push({ sessionId: session.id, workSeconds, restSeconds, volumeGramReps });
        }
      }
    }

    const estimate = estimateDay({
      localDate: date,
      profile,
      weightGrams: current?.weightGrams,
      trainings: [],
      trainingKcal: trainings.map((t) => t.energy.kcal),
    });

    const day: EnergyDay = {
      localDate: date,
      intakeComplete: ctx.completeByDate.get(date) === true,
      estimate,
      balance: dailyBalance(intakeKcal, estimate),
      trainings,
    };
    if (intakeKcal !== undefined) day.intakeKcal = intakeKcal;
    if (weighedToday) day.weightKg = weighedToday.weightGrams / 1000;
    if (trainingsWithoutKcal.length > 0) day.trainingsWithoutKcal = trainingsWithoutKcal;
    return day;
  }

  /**
   * Melhor e1RM (Epley) por exercício nas sessões concluídas até `date` (inclusive),
   * só com séries de trabalho que têm carga e repetições.
   */
  private bestE1rmUntil(ctx: DayContext, date: LocalDate): Record<string, number> {
    const best: Record<string, number> = {};
    for (const { localDate, sets } of ctx.sessions) {
      if (localDate > date) continue;
      for (const set of sets) {
        if (set.isWarmup || set.loadGrams === undefined || set.reps === undefined) continue;
        if (set.loadGrams <= 0 || set.reps <= 0) continue;
        const e1rm = epleyE1rmGrams(set.loadGrams, set.reps);
        if (e1rm > (best[set.exerciseId] ?? 0)) best[set.exerciseId] = e1rm;
      }
    }
    return best;
  }
}

/** Altura, ano de nascimento, sexo e nível de atividade: o que a fórmula pede além do peso. */
function isProfileComplete(profile: EnergyProfile | undefined): boolean {
  return (
    profile !== undefined &&
    profile.heightCm !== undefined &&
    profile.birthYear !== undefined &&
    profile.sex !== undefined &&
    profile.activityLevel !== undefined
  );
}

function toSetForEnergy(set: SetLog): SetForEnergy {
  const out: SetForEnergy = { exerciseId: set.exerciseId, isWarmup: set.isWarmup, loggedAtUtc: set.loggedAtUtc };
  if (set.reps !== undefined) out.reps = set.reps;
  if (set.loadGrams !== undefined) out.loadGrams = set.loadGrams;
  if (set.durationSeconds !== undefined) out.durationSeconds = set.durationSeconds;
  if (set.rir !== undefined) out.rir = set.rir;
  if (set.restActualSeconds !== undefined) out.restActualSeconds = set.restActualSeconds;
  if (set.restPlannedSeconds !== undefined) out.restPlannedSeconds = set.restPlannedSeconds;
  if (set.restAddedSeconds !== undefined) out.restAddedSeconds = set.restAddedSeconds;
  return out;
}

/**
 * Descanso planejado por exercício no dia do plano da sessão. Vem do plano ATUAL:
 * a sessão guarda só o número da revisão (`planRevisionSnapshot`), não o descanso
 * daquela revisão, e os planos são sobrescritos ao editar. Editar o descanso do
 * plano recalcula o gasto dos treinos antigos.
 */
function plannedRest(plan: TrainingPlan | undefined, dayId: string): Record<string, number | undefined> {
  const day = plan?.days.find((d) => d.id === dayId);
  return Object.fromEntries((day?.exercises ?? []).map((e) => [e.exerciseId, e.restSeconds]));
}
