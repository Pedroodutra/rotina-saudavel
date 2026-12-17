import type { WeightCondition, WeightLog } from './energy';
import type { SetLog } from './training/types';
import type { LocalDate } from './types';

/**
 * Evolução (H25): só descreve, nunca julga. Sem "bom/ruim", sem metas, sem
 * previsões. Toda estimativa leva fórmula, margem e versão.
 */

export const E1RM_FORMULA_VERSION = 'e1rm-epley@1';
export const E1RM_FORMULA_LABEL = 'Epley: carga × (1 + repetições ÷ 30)';
/** Margem exibida da força estimada (fração). Epley perde precisão acima de ~10 reps. */
export const E1RM_MARGIN = 0.1;
export const MOVING_AVERAGE_DAYS = 7;

/** Palavras proibidas nos textos (teste de "sem adjetivo de avaliação"). */
export const JUDGMENT_WORDS: readonly string[] = ['bom', 'boa', 'ruim', 'ótimo', 'ótima', 'excelente', 'parabéns', 'piorou', 'melhorou', 'fraco', 'forte', 'meta'];

export const EVOLUTION_NOTE =
  'Peso subindo junto com a força pode ser ganho de músculo. A balança é só um ponto de avaliação.';

export type EvolutionPart = 'strength' | 'weight' | 'consistency';

export interface StrengthMark {
  date: LocalDate;
  loadGrams: number;
  reps: number;
  e1rmGrams: number;
  e1rmMinGrams: number;
  e1rmMaxGrams: number;
  formulaVersion: string;
}

export interface WeightPoint {
  date: LocalDate;
  weightGrams: number;
  /** Média móvel de 7 dias dentro da mesma condição. */
  movingAverageGrams: number;
}

export interface ConsistencyWeek {
  weekStart: LocalDate;
  workoutsDone: number;
  averageWaterMl: number;
}

export function estimateE1rm(_loadGrams: number, _reps: number): Pick<StrengthMark, 'e1rmGrams' | 'e1rmMinGrams' | 'e1rmMaxGrams' | 'formulaVersion'> {
  // SCAFFOLD: substituir em T-326
  throw new Error('não implementado');
}

/** Melhor série de trabalho por dia (maior e1RM) de um exercício, em ordem de data. */
export function strengthMarks(_sets: readonly SetLog[], _exerciseId: string, _timeZoneId: string): StrengthMark[] {
  // SCAFFOLD: substituir em T-326
  throw new Error('não implementado');
}

/** "sua carga no supino subiu de 40 para 50 kg em 8 semanas" (subiu / ficou igual / desceu). */
export function describeStrengthChange(_exerciseName: string, _marks: readonly StrengthMark[]): string | undefined {
  // SCAFFOLD: substituir em T-326
  throw new Error('não implementado');
}

/** Séries separadas por condição (ausente = 'unknown'), cada uma com média móvel de 7 dias. */
export function weightSeries(_logs: readonly WeightLog[]): Partial<Record<WeightCondition | 'unknown', WeightPoint[]>> {
  // SCAFFOLD: substituir em T-326
  throw new Error('não implementado');
}

export function consistencyWeeks(_input: {
  completedWorkoutDates: readonly LocalDate[];
  waterTotalsByDate: Readonly<Record<LocalDate, number>>;
  from: LocalDate;
  to: LocalDate;
}): ConsistencyWeek[] {
  // SCAFFOLD: substituir em T-326
  throw new Error('não implementado');
}
