import type { IsoUtc, ValidationResult, Weekday } from '../types';
import type { MuscleGroup } from './muscle-groups';
import type { ExerciseDefinition, PlanExercise, TrainingPlan } from './types';

/**
 * Assistente de criação de treino (H18). Só monta um `TrainingPlan` comum:
 * depois de criado, é editado como qualquer plano. Os valores padrão são um
 * ponto de partida genérico ("padrão, ajuste como quiser"), nunca prescrição.
 */

/** Ponto de partida exibido como "padrão, ajuste como quiser". */
export const DEFAULT_PRESCRIPTION = { plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 } as const;

export const MIN_TIMES_PER_WEEK = 2;
export const MAX_TIMES_PER_WEEK = 7;

/** Divisões oferecidas: A, AB, ABC, ABCD, ABCDE. */
export const SPLIT_SIZES = [1, 2, 3, 4, 5] as const;
export type SplitSize = (typeof SPLIT_SIZES)[number];

/** Quantos exercícios o "Sugerir" põe por grupo (1 ou 2). */
export const SUGGEST_PER_GROUP = 2;

export interface WizardWorkout {
  /** "A", "B"… */
  label: string;
  groups: MuscleGroup[];
  exercises: PlanExercise[];
}

export interface WizardInput {
  timesPerWeek: number;
  weekdays: Weekday[];
  splitSize: SplitSize;
  workouts: WizardWorkout[];
}

/** ['A'], ['A','B'], … até 'ABCDE'. */
export function splitLabels(_size: SplitSize): string[] {
  // SCAFFOLD: substituir em T-310
  throw new Error('não implementado');
}

/**
 * Passo 1: 2 a 7 vezes e exatamente essa quantidade de dias marcados.
 * Passos 3–4: cada treino com pelo menos um grupo e um exercício.
 */
export function validateWizard(_input: WizardInput, _step: 'schedule' | 'split' | 'groups' | 'exercises' | 'all'): ValidationResult {
  // SCAFFOLD: substituir em T-310
  throw new Error('não implementado');
}

/** Exercícios do catálogo (não arquivados) só dos grupos escolhidos, agrupados por grupo. */
export function exercisesForGroups(
  _catalog: readonly ExerciseDefinition[],
  _groups: readonly MuscleGroup[],
): Partial<Record<MuscleGroup, ExerciseDefinition[]>> {
  // SCAFFOLD: substituir em T-310
  throw new Error('não implementado');
}

/** "Sugerir": 1 ou 2 exercícios por grupo, determinístico (mesma entrada ⇒ mesma sugestão). */
export function suggestExercises(_catalog: readonly ExerciseDefinition[], _groups: readonly MuscleGroup[]): PlanExercise[] {
  // SCAFFOLD: substituir em T-310
  throw new Error('não implementado');
}

/** Plano ativo com os dias A, B, C… e `allowedWeekdays` = dias marcados. */
export function buildPlanFromWizard(_input: WizardInput, _id: string, _nowUtc: IsoUtc): TrainingPlan {
  // SCAFFOLD: substituir em T-310
  throw new Error('não implementado');
}
