import type { IsoUtc, LocalDate, TimeZoneId } from './types';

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
 * Tabela MET própria e pequena (musculação). Valores a CONFERIR na fonte em T-104,
 * que registra aqui o código e a descrição de cada linha do Compendium.
 */
export const TRAINING_MET: Readonly<Record<TrainingIntensity, { met: number; compendiumCode: string }>> = {
  light: { met: 3.5, compendiumCode: 'a conferir' }, // SCAFFOLD: substituir em T-104
  moderate: { met: 5.0, compendiumCode: 'a conferir' }, // SCAFFOLD: substituir em T-104
  vigorous: { met: 6.0, compendiumCode: 'a conferir' }, // SCAFFOLD: substituir em T-104
};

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

export interface WeightLog {
  id: string;
  weightGrams: number;
  recordedAtUtc: IsoUtc;
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
  createdAtUtc: IsoUtc;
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
export function restingEnergyKcal(_input: { weightKg: number; heightCm: number; ageYears: number; sex: FormulaSex }): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
}

/** `(MET − 1) × kg × horas`: MET líquido, para não contar o repouso duas vezes. */
export function trainingNetKcal(_met: number, _weightKg: number, _durationSeconds: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
}

/** Perfil vigente no dia: o de maior `effectiveFrom` ≤ `date`. */
export function profileAt(_profiles: readonly EnergyProfile[], _date: LocalDate): EnergyProfile | undefined {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
}

/** Último peso registrado até o fim do dia `date`. */
export function weightAt(_logs: readonly WeightLog[], _date: LocalDate): WeightLog | undefined {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
}

export function estimateDay(_input: {
  localDate: LocalDate;
  profile: EnergyProfile | undefined;
  weightGrams: number | undefined;
  trainings: readonly TrainingForEnergy[];
}): DailyEnergyEstimate {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
}

/**
 * `ingestão informada − gasto estimado`, como faixa. `intakeKcal` ausente
 * (nenhuma refeição registrada no dia) ⇒ "ingestão incompleta", sem conclusão.
 */
export function dailyBalance(_intakeKcal: number | undefined, _estimate: DailyEnergyEstimate): DailyBalance {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-104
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

/**
 * Gasto de uma sessão por segmentos de trabalho e descanso (D-E1).
 * `plannedRestSeconds` por exercício limita o descanso real a 2× o planejado.
 */
export function trainingSessionEnergy(_input: {
  sets: readonly SetForEnergy[];
  secondsPerRepByExercise: Readonly<Record<string, number | undefined>>;
  plannedRestSecondsByExercise: Readonly<Record<string, number | undefined>>;
  bestE1rmGramsByExercise: Readonly<Record<string, number | undefined>>;
  weightKg: number;
}): TrainingSessionEnergy {
  // SCAFFOLD: substituir em T-104
  throw new Error('não implementado');
}
