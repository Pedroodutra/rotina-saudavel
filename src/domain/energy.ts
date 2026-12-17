import { assertTimeZone, isLocalDate } from './time';
import type { IsoUtc, LocalDate, TimeZoneId, ValidationResult } from './types';

/**
 * Gasto e balanço energético ESTIMADOS (H15). Regra 7 da seção 3 do plano: toda
 * estimativa mostra fonte, premissas, margem de erro e versão da fórmula.
 * Proibido aqui: prever perda de peso, regra dos 7.700 kcal/kg, recomendar
 * déficit/meta/piso calórico, rótulos de "bom/ruim".
 */

/** Versão do modelo: entra em toda estimativa exibida ou exportada. */
export const ENERGY_MODEL_VERSION = 'energy-model@1';
/** Versão do texto de consentimento do Balanço. */
export const ENERGY_CONSENT_VERSION = 'balanco-consentimento@1';

/** Margens exibidas (fração). */
export const REE_MARGIN = 0.1;
export const TRAINING_MARGIN = 0.25;

export type FormulaSex = 'male' | 'female';
export type DailyActivityLevel = 'mostly_sitting' | 'standing_walking' | 'physical_work';
export type TrainingIntensity = 'light' | 'moderate' | 'vigorous';

/** Fatores de atividade do dia a dia (fora do treino), da especificação H15. */
export const ACTIVITY_FACTORS: Readonly<Record<DailyActivityLevel, number>> = {
  mostly_sitting: 1.2,
  standing_walking: 1.4,
  physical_work: 1.6,
};

/** Citação exibida na tela junto da tabela MET. */
export const MET_SOURCE =
  'Herrmann SD et al. 2024 Adult Compendium of Physical Activities. J Sport Health Sci. 2024;13(1):6–12.';

/**
 * Tabela MET própria e pequena (musculação), conferida no 2024 Adult Compendium
 * (seção Conditioning Exercise, pacompendium.com):
 * - leve: 02054, 3,5 MET — resistance (weight) training, multiple exercises, 8–15 reps at varied resistance;
 * - moderada: 02052, 5,0 MET — resistance (weight) training, squats and deadlifts, slow or explosive effort;
 * - vigorosa: 02050, 6,0 MET — resistance weight lifting (free weights or machines), powerlifting or bodybuilding, vigorous effort.
 * O Compendium não tem linhas "leve/moderada" com esse nome para musculação; as duas
 * primeiras são as linhas mais próximas, e a escolha é uma premissa do modelo.
 */
export const TRAINING_MET: Readonly<Record<TrainingIntensity, { met: number; compendiumCode: string }>> = {
  light: { met: 3.5, compendiumCode: '02054' },
  moderate: { met: 5.0, compendiumCode: '02052' },
  vigorous: { met: 6.0, compendiumCode: '02050' },
};

/** MET dos segmentos de descanso entre séries (D-E1). */
export const REST_MET = 1.5;
/** Segundos por repetição quando o exercício não define (D-E1). */
export const DEFAULT_SECONDS_PER_REP = 3;
/** Teto do descanso real quando o exercício não tem descanso planejado. */
export const UNPLANNED_REST_CAP_SECONDS = 300;
/** Fração do melhor e1RM a partir da qual a série conta como vigorosa. */
export const VIGOROUS_E1RM_FRACTION = 0.8;
/** RIR a partir do qual (para baixo) a série conta como vigorosa. */
export const VIGOROUS_MAX_RIR = 2;

/**
 * Medidas e preferências para a estimativa. Histórico por `effectiveFrom`:
 * trocar o fator hoje não reescreve os dias anteriores.
 */
export interface EnergyProfile {
  id: string;
  effectiveFrom: LocalDate;
  heightCm?: number;
  birthYear?: number;
  sex?: FormulaSex;
  activityLevel?: DailyActivityLevel;
  trainingIntensity: TrainingIntensity;
  createdAtUtc: IsoUtc;
}

/** Corte 3 (H24): condição da pesagem. Só pesagens na mesma condição são comparadas. */
export type WeightCondition = 'fasting' | 'post_workout' | 'other';
export const WEIGHT_CONDITIONS: readonly WeightCondition[] = ['fasting', 'post_workout', 'other'];

export interface WeightLog {
  id: string;
  weightGrams: number;
  /**
   * Corte 3 (H24). Ausente = pesagem antiga, sem condição informada (grupo próprio).
   * Fica em claro, ao lado da data; o peso continua cifrado.
   */
  condition?: WeightCondition;
  recordedAtUtc: IsoUtc;
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
  createdAtUtc: IsoUtc;
}

/** Limites de coerência das medidas do perfil (os mesmos da tela de Balanço). */
export const HEIGHT_CM_MIN = 50;
export const HEIGHT_CM_MAX = 260;
export const BIRTH_YEAR_MIN = 1900;
export const BIRTH_YEAR_MAX = 2100;

const FORMULA_SEXES: ReadonlySet<string> = new Set<FormulaSex>(['male', 'female']);
const ENERGY_PROFILE_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'effectiveFrom',
  'heightCm',
  'birthYear',
  'sex',
  'activityLevel',
  'trainingIntensity',
  'createdAtUtc',
]);
const WEIGHT_LOG_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'weightGrams',
  'condition',
  'recordedAtUtc',
  'localDate',
  'timeZoneId',
  'createdAtUtc',
]);

/** Instante ISO completo (`YYYY-MM-DDT…`) que o `Date` entende; usado também pelo backup. */
export function isIsoInstant(value: unknown): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

/** Mesma regra do repositório (`assertTimeZone`): fuso IANA que o `Intl` reconhece. */
function isTimeZone(value: string): boolean {
  if (value === '') return false;
  try {
    assertTimeZone(value);
    return true;
  } catch {
    return false;
  }
}

function unknownFields(value: object, known: ReadonlySet<string>): string[] {
  return Object.keys(value).filter((k) => !known.has(k));
}

/**
 * Confere um perfil vindo de fora (ex.: backup): só campos conhecidos, `effectiveFrom`
 * data local real, altura e ano dentro dos limites e enums da lista fechada.
 */
export function validateEnergyProfile(profile: EnergyProfile): ValidationResult {
  const errors: string[] = [];
  const p = profile as unknown as Record<string, unknown>;
  const extra = unknownFields(p, ENERGY_PROFILE_FIELDS);
  if (extra.length > 0) errors.push(`Campo desconhecido no perfil: ${extra.join(', ')}.`);
  if (typeof p.id !== 'string' || p.id === '') errors.push('Perfil sem id.');
  if (typeof p.effectiveFrom !== 'string' || !isLocalDate(p.effectiveFrom)) {
    errors.push('Data de início do perfil inválida.');
  }
  if (!isIsoInstant(p.createdAtUtc)) errors.push('Data de criação do perfil inválida.');
  if (p.heightCm !== undefined) {
    const h = p.heightCm;
    if (typeof h !== 'number' || !Number.isFinite(h) || h < HEIGHT_CM_MIN || h > HEIGHT_CM_MAX) {
      errors.push(`Altura deve ser um número entre ${HEIGHT_CM_MIN} e ${HEIGHT_CM_MAX} cm.`);
    }
  }
  if (p.birthYear !== undefined) {
    const y = p.birthYear;
    if (typeof y !== 'number' || !Number.isInteger(y) || y < BIRTH_YEAR_MIN || y > BIRTH_YEAR_MAX) {
      errors.push(`Ano de nascimento deve ser inteiro entre ${BIRTH_YEAR_MIN} e ${BIRTH_YEAR_MAX}.`);
    }
  }
  if (p.sex !== undefined && (typeof p.sex !== 'string' || !FORMULA_SEXES.has(p.sex))) {
    errors.push('Sexo da fórmula desconhecido.');
  }
  if (p.activityLevel !== undefined && (typeof p.activityLevel !== 'string' || !Object.hasOwn(ACTIVITY_FACTORS, p.activityLevel))) {
    errors.push('Nível de atividade desconhecido.');
  }
  if (typeof p.trainingIntensity !== 'string' || !Object.hasOwn(TRAINING_MET, p.trainingIntensity)) {
    errors.push('Intensidade de treino desconhecida.');
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * Confere um registro de peso vindo de fora (ex.: backup): só campos conhecidos,
 * `weightGrams` inteiro > 0, `localDate` data real e instantes ISO.
 */
export function validateWeightLog(log: WeightLog): ValidationResult {
  const errors: string[] = [];
  const w = log as unknown as Record<string, unknown>;
  const extra = unknownFields(w, WEIGHT_LOG_FIELDS);
  if (extra.length > 0) errors.push(`Campo desconhecido no peso: ${extra.join(', ')}.`);
  if (typeof w.id !== 'string' || w.id === '') errors.push('Peso sem id.');
  if (typeof w.weightGrams !== 'number' || !Number.isInteger(w.weightGrams) || w.weightGrams <= 0) {
    errors.push('Peso deve ser um número inteiro de gramas maior que zero.');
  }
  if (!isIsoInstant(w.recordedAtUtc)) errors.push('Instante da pesagem inválido.');
  if (typeof w.localDate !== 'string' || !isLocalDate(w.localDate)) errors.push('Data local do peso inválida.');
  if (typeof w.timeZoneId !== 'string' || !isTimeZone(w.timeZoneId)) errors.push('Fuso do peso inválido.');
  if (!isIsoInstant(w.createdAtUtc)) errors.push('Data de criação do peso inválida.');
  if (w.condition !== undefined && !isWeightCondition(w.condition)) {
    errors.push('Condição da pesagem inválida (use em jejum, depois do treino ou outro horário).');
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function isWeightCondition(value: unknown): value is WeightCondition {
  return typeof value === 'string' && (WEIGHT_CONDITIONS as readonly string[]).includes(value);
}

/** Treino CONCLUÍDO e confirmado (pulado/descartado nunca chega aqui). */
export interface TrainingForEnergy {
  startedAtUtc: IsoUtc;
  endedAtUtc: IsoUtc;
}

export type MissingInput = 'weight' | 'height' | 'birthYear' | 'sex' | 'activityLevel';

export interface KcalRange {
  min: number;
  max: number;
}

export type DailyEnergyEstimate =
  | {
      ok: true;
      modelVersion: typeof ENERGY_MODEL_VERSION;
      localDate: LocalDate;
      /** Mifflin-St Jeor, kcal/dia. */
      reeKcal: number;
      activityFactor: number;
      trainingNetKcal: number;
      /** (REE × fator) ± 10% somado a treino ± 25%. */
      expenditure: KcalRange;
      /** Textos curtos de premissas para a tela (idade aproximada pelo ano, MET usado etc.). */
      assumptions: string[];
    }
  | { ok: false; modelVersion: typeof ENERGY_MODEL_VERSION; localDate: LocalDate; missing: MissingInput[] };

export type DailyBalance =
  | { status: 'incomplete_intake' }
  | { status: 'missing_inputs'; missing: MissingInput[] }
  | { status: 'estimate'; modelVersion: typeof ENERGY_MODEL_VERSION; intakeKcal: number; balance: KcalRange };

/** `10×kg + 6,25×cm − 5×idade + 5` (masculino) ou `− 161` (feminino). */
export function restingEnergyKcal(input: { weightKg: number; heightCm: number; ageYears: number; sex: FormulaSex }): number {
  const base = 10 * input.weightKg + 6.25 * input.heightCm - 5 * input.ageYears;
  return base + (input.sex === 'male' ? 5 : -161);
}

/** `(MET − 1) × kg × horas`: MET líquido, para não contar o repouso duas vezes. */
export function trainingNetKcal(met: number, weightKg: number, durationSeconds: number): number {
  if (durationSeconds <= 0) return 0;
  return (met - 1) * weightKg * (durationSeconds / 3600);
}

/**
 * Perfil vigente no dia: o de maior `effectiveFrom` ≤ `date`. Empate no
 * `effectiveFrom` (salvo de novo no mesmo dia): vale o `createdAtUtc` mais recente.
 */
export function profileAt(profiles: readonly EnergyProfile[], date: LocalDate): EnergyProfile | undefined {
  let best: EnergyProfile | undefined;
  for (const p of profiles) {
    if (p.effectiveFrom > date) continue;
    if (
      !best ||
      p.effectiveFrom > best.effectiveFrom ||
      (p.effectiveFrom === best.effectiveFrom && p.createdAtUtc > best.createdAtUtc)
    ) {
      best = p;
    }
  }
  return best;
}

/** Último peso registrado até o fim do dia `date`. */
export function weightAt(logs: readonly WeightLog[], date: LocalDate): WeightLog | undefined {
  let best: WeightLog | undefined;
  for (const w of logs) {
    if (w.localDate > date) continue;
    if (
      !best ||
      w.localDate > best.localDate ||
      (w.localDate === best.localDate && w.recordedAtUtc > best.recordedAtUtc)
    ) {
      best = w;
    }
  }
  return best;
}

function durationSecondsBetween(startUtc: IsoUtc, endUtc: IsoUtc): number {
  const ms = Date.parse(endUtc) - Date.parse(startUtc);
  return Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
}

const intensityLabel: Readonly<Record<TrainingIntensity, string>> = {
  light: 'leve',
  moderate: 'moderada',
  vigorous: 'vigorosa',
};

export function estimateDay(input: {
  localDate: LocalDate;
  profile: EnergyProfile | undefined;
  weightGrams: number | undefined;
  trainings: readonly TrainingForEnergy[];
  /**
   * Gasto de treino já calculado por sessão (`trainingSessionEnergy`, D-E1). Quando
   * informado, tem prioridade sobre o cálculo por MET × duração de `trainings`.
   */
  trainingKcal?: readonly (KcalRange & { point: number })[];
}): DailyEnergyEstimate {
  const { localDate, profile, weightGrams } = input;
  const missing: MissingInput[] = [];
  if (weightGrams === undefined) missing.push('weight');
  if (profile?.heightCm === undefined) missing.push('height');
  if (profile?.birthYear === undefined) missing.push('birthYear');
  if (profile?.sex === undefined) missing.push('sex');
  if (profile?.activityLevel === undefined) missing.push('activityLevel');
  if (
    missing.length > 0 ||
    !profile ||
    weightGrams === undefined ||
    profile.heightCm === undefined ||
    profile.birthYear === undefined ||
    profile.sex === undefined ||
    profile.activityLevel === undefined
  ) {
    return { ok: false, modelVersion: ENERGY_MODEL_VERSION, localDate, missing };
  }

  const weightKg = weightGrams / 1000;
  const ageYears = Number(localDate.slice(0, 4)) - profile.birthYear;
  const reeKcal = restingEnergyKcal({ weightKg, heightCm: profile.heightCm, ageYears, sex: profile.sex });
  const activityFactor = ACTIVITY_FACTORS[profile.activityLevel];
  const met = TRAINING_MET[profile.trainingIntensity];
  const daily = reeKcal * activityFactor;
  let training: KcalRange & { point: number };
  if (input.trainingKcal) {
    training = input.trainingKcal.reduce(
      (sum, t) => ({ min: sum.min + t.min, max: sum.max + t.max, point: sum.point + t.point }),
      { min: 0, max: 0, point: 0 },
    );
  } else {
    const point = input.trainings.reduce(
      (sum, t) => sum + trainingNetKcal(met.met, weightKg, durationSecondsBetween(t.startedAtUtc, t.endedAtUtc)),
      0,
    );
    training = { min: point * (1 - TRAINING_MARGIN), max: point * (1 + TRAINING_MARGIN), point };
  }

  return {
    ok: true,
    modelVersion: ENERGY_MODEL_VERSION,
    localDate,
    reeKcal,
    activityFactor,
    trainingNetKcal: training.point,
    expenditure: {
      min: daily * (1 - REE_MARGIN) + training.min,
      max: daily * (1 + REE_MARGIN) + training.max,
    },
    assumptions: [
      `Repouso pela fórmula de Mifflin-St Jeor, margem de ±${REE_MARGIN * 100}%.`,
      `Idade aproximada pelo ano de nascimento (${ageYears} anos, ±1 ano).`,
      `Fator de atividade do dia a dia: ${activityFactor}.`,
      input.trainingKcal
        ? `Treino: por séries (trabalho com MET ${TRAINING_MET.light.met}/${TRAINING_MET.moderate.met}/${TRAINING_MET.vigorous.met} por intensidade da série, descanso com MET ${REST_MET}), margem de ±${TRAINING_MARGIN * 100}%.`
        : `Treino: MET ${met.met} (intensidade ${intensityLabel[profile.trainingIntensity]}, Compendium ${met.compendiumCode}), margem de ±${TRAINING_MARGIN * 100}%.`,
      `Fonte do MET: ${MET_SOURCE}`,
    ],
  };
}

/**
 * `ingestão informada − gasto estimado`, como faixa. `intakeKcal` ausente
 * (nenhuma refeição registrada no dia) ⇒ "ingestão incompleta", sem conclusão.
 */
export function dailyBalance(intakeKcal: number | undefined, estimate: DailyEnergyEstimate): DailyBalance {
  if (intakeKcal === undefined) return { status: 'incomplete_intake' };
  if (!estimate.ok) return { status: 'missing_inputs', missing: estimate.missing };
  return {
    status: 'estimate',
    modelVersion: ENERGY_MODEL_VERSION,
    intakeKcal,
    balance: { min: intakeKcal - estimate.expenditure.max, max: intakeKcal - estimate.expenditure.min },
  };
}

/** Série como a estimativa de gasto precisa (D-E1). */
export interface SetForEnergy {
  exerciseId: string;
  reps?: number;
  loadGrams?: number;
  durationSeconds?: number;
  rir?: number;
  isWarmup: boolean;
  loggedAtUtc: string;
  /** Descanso medido depois desta série (corte 3, `finishRest`). Tem prioridade sobre o intervalo. */
  restActualSeconds?: number;
  /** Descanso planejado desta série (padrão da sessão), sem os acréscimos. */
  restPlannedSeconds?: number;
  /** Acréscimos ("+30 s") ao descanso desta série. */
  restAddedSeconds?: number;
}

/** Piso do teto do descanso medido: um descanso planejado curto ainda admite até 5 min. */
export const MEASURED_REST_CAP_FLOOR_SECONDS = 300;

/**
 * Teto do descanso medido (cronômetro esquecido não infla o gasto):
 * min(real, max(2 × (planejado + acréscimos), 300 s)). O planejado é o da série;
 * sem ele, o do exercício; sem nenhum, vale só o piso.
 */
function cappedMeasuredRest(set: SetForEnergy, plannedRest: number | undefined): number {
  const actual = Math.max(0, set.restActualSeconds ?? 0);
  const planned = set.restPlannedSeconds ?? plannedRest;
  if (planned === undefined) return Math.min(actual, MEASURED_REST_CAP_FLOOR_SECONDS);
  const cap = Math.max(2 * (planned + Math.max(0, set.restAddedSeconds ?? 0)), MEASURED_REST_CAP_FLOOR_SECONDS);
  return Math.min(actual, cap);
}

/** Descanso medido utilizável: real, planejado e acréscimos (quando presentes) finitos. */
function hasFiniteMeasuredRest(set: SetForEnergy): boolean {
  return [set.restActualSeconds, set.restPlannedSeconds, set.restAddedSeconds].every(
    (v) => v === undefined || Number.isFinite(v),
  );
}

/** Detalhamento do gasto de uma sessão de treino, por segmentos. */
export interface TrainingSessionEnergy {
  workSeconds: number;
  restSeconds: number;
  /** Σ carga × repetições das séries de trabalho, em gramas·rep. */
  volumeGramReps: number;
  kcal: KcalRange & { point: number };
  modelVersion: typeof ENERGY_MODEL_VERSION;
}

function setWorkSeconds(set: SetForEnergy, secondsPerRep: number | undefined): number {
  if (set.durationSeconds !== undefined) return Math.max(0, set.durationSeconds);
  return Math.max(0, set.reps ?? 0) * (secondsPerRep ?? DEFAULT_SECONDS_PER_REP);
}

function setIntensity(set: SetForEnergy, bestE1rmGrams: number | undefined): TrainingIntensity {
  if (set.isWarmup) return 'light';
  if (set.rir !== undefined && set.rir <= VIGOROUS_MAX_RIR) return 'vigorous';
  if (
    set.loadGrams !== undefined &&
    bestE1rmGrams !== undefined &&
    bestE1rmGrams > 0 &&
    set.loadGrams >= VIGOROUS_E1RM_FRACTION * bestE1rmGrams
  ) {
    return 'vigorous';
  }
  return 'moderate';
}

/**
 * Descanso entre a série anterior e a atual. Com o descanso medido gravado na anterior
 * (`restActualSeconds`), usa ele com o teto de `cappedMeasuredRest`; sem ele (ou com
 * algum dos campos do descanso medido não finito), o intervalo
 * entre os registros com o teto do descanso planejado da anterior (corte 2).
 */
function restBetween(previous: SetForEnergy, current: SetForEnergy, currentWork: number, plannedRest: number | undefined): number {
  if (previous.restActualSeconds !== undefined && hasFiniteMeasuredRest(previous)) {
    return cappedMeasuredRest(previous, plannedRest);
  }
  if (!previous.loggedAtUtc || !current.loggedAtUtc) return plannedRest ?? 0;
  const gapSeconds = (Date.parse(current.loggedAtUtc) - Date.parse(previous.loggedAtUtc)) / 1000;
  if (!Number.isFinite(gapSeconds)) return plannedRest ?? 0;
  const rest = Math.max(0, gapSeconds - currentWork);
  const cap = plannedRest !== undefined ? 2 * plannedRest : UNPLANNED_REST_CAP_SECONDS;
  return Math.min(rest, cap);
}

/**
 * Gasto de uma sessão por segmentos de trabalho e descanso (D-E1).
 * `plannedRestSeconds` por exercício limita o descanso estimado pelo intervalo a 2× o
 * planejado; o descanso medido (`restActualSeconds`) entra até o teto
 * min(real, max(2 × (planejado + acréscimos), 300 s)).
 */
export function trainingSessionEnergy(input: {
  sets: readonly SetForEnergy[];
  secondsPerRepByExercise: Readonly<Record<string, number | undefined>>;
  plannedRestSecondsByExercise: Readonly<Record<string, number | undefined>>;
  bestE1rmGramsByExercise: Readonly<Record<string, number | undefined>>;
  weightKg: number;
}): TrainingSessionEnergy {
  const sets = [...input.sets].sort((a, b) => (a.loggedAtUtc < b.loggedAtUtc ? -1 : a.loggedAtUtc > b.loggedAtUtc ? 1 : 0));
  let workSeconds = 0;
  let restSeconds = 0;
  let volumeGramReps = 0;
  let point = 0;

  sets.forEach((set, i) => {
    const work = setWorkSeconds(set, input.secondsPerRepByExercise[set.exerciseId]);
    const met = TRAINING_MET[setIntensity(set, input.bestE1rmGramsByExercise[set.exerciseId])].met;
    workSeconds += work;
    point += trainingNetKcal(met, input.weightKg, work);
    if (!set.isWarmup && set.loadGrams !== undefined && set.reps !== undefined) {
      volumeGramReps += set.loadGrams * set.reps;
    }
    const previous = sets[i - 1];
    if (previous) {
      const rest = restBetween(previous, set, work, input.plannedRestSecondsByExercise[previous.exerciseId]);
      restSeconds += rest;
      point += trainingNetKcal(REST_MET, input.weightKg, rest);
    }
  });

  return {
    workSeconds,
    restSeconds,
    volumeGramReps,
    kcal: { min: point * (1 - TRAINING_MARGIN), max: point * (1 + TRAINING_MARGIN), point },
    modelVersion: ENERGY_MODEL_VERSION,
  };
}
