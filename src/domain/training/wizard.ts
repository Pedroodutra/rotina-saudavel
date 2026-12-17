import type { IsoUtc, ValidationResult, Weekday } from '../types';
import { equipmentKindOf, muscleGroupOf, type MuscleGroup } from './muscle-groups';
import type { ExerciseDefinition, PlanExercise, TrainingPlan } from './types';

/**
 * Assistente de criação de treino (H18). Só monta um `TrainingPlan` comum:
 * depois de criado, é editado como qualquer plano. Os valores padrão são um
 * ponto de partida genérico ("padrão, ajuste como quiser"), nunca prescrição.
 */

/** Ponto de partida exibido como "padrão, ajuste como quiser". */
export const DEFAULT_PRESCRIPTION = { plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 } as const;

/** Limites da prescrição (inteiros, inclusive): evitam um plano absurdo por erro de digitação. */
export const PRESCRIPTION_LIMITS = {
  sets: { min: 1, max: 20 },
  reps: { min: 1, max: 100 },
  restSeconds: { min: 1, max: 600 },
} as const;

/** Ausente (campo opcional de `PlanExercise`) não tem limite a conferir. */
function inRange(value: number | undefined, limits: { min: number; max: number }): boolean {
  return value === undefined || (Number.isInteger(value) && value >= limits.min && value <= limits.max);
}

/** Mensagem do primeiro problema da prescrição de um exercício, ou `undefined` (campos ausentes passam). */
export function prescriptionError(exercise: PlanExercise, name: string): string | undefined {
  const { sets, reps, restSeconds } = PRESCRIPTION_LIMITS;
  if (!inRange(exercise.plannedSets, sets)) return `Em ${name}, séries: de ${sets.min} a ${sets.max} (número inteiro).`;
  if (!inRange(exercise.repMin, reps) || !inRange(exercise.repMax, reps)) {
    return `Em ${name}, repetições: de ${reps.min} a ${reps.max} (número inteiro).`;
  }
  if (exercise.repMin !== undefined && exercise.repMax !== undefined && exercise.repMin > exercise.repMax) return `Em ${name}, as repetições mínimas não podem passar das máximas.`;
  if (!inRange(exercise.restSeconds, restSeconds)) {
    return `Em ${name}, descanso: de ${restSeconds.min} a ${restSeconds.max} s (número inteiro).`;
  }
  return undefined;
}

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

const LETTERS = 'ABCDE';

/** ['A'], ['A','B'], … até 'ABCDE'. */
export function splitLabels(size: SplitSize): string[] {
  return LETTERS.slice(0, size).split('');
}

type WizardStep = 'schedule' | 'split' | 'groups' | 'exercises' | 'all';

function scheduleErrors(input: WizardInput): string[] {
  const { timesPerWeek, weekdays } = input;
  if (!Number.isInteger(timesPerWeek) || timesPerWeek < MIN_TIMES_PER_WEEK || timesPerWeek > MAX_TIMES_PER_WEEK) {
    return [`Escolha de ${MIN_TIMES_PER_WEEK} a ${MAX_TIMES_PER_WEEK} vezes por semana.`];
  }
  const valid = weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const distinct = new Set(weekdays).size;
  if (!valid || distinct !== weekdays.length || distinct !== timesPerWeek) {
    return [`Marque exatamente ${timesPerWeek} dias da semana (${distinct} marcados).`];
  }
  return [];
}

function splitErrors(input: WizardInput): string[] {
  if (!SPLIT_SIZES.includes(input.splitSize)) return ['Escolha uma divisão de A a ABCDE.'];
  if (input.workouts.length !== input.splitSize) return ['Cada letra da divisão precisa de um treino.'];
  return [];
}

function groupErrors(input: WizardInput): string[] {
  return input.workouts.filter((w) => w.groups.length === 0).map((w) => `Escolha pelo menos um grupamento para o treino ${w.label}.`);
}

function exerciseErrors(input: WizardInput): string[] {
  return input.workouts.flatMap((w) => {
    if (w.exercises.length === 0) return [`Escolha pelo menos um exercício para o treino ${w.label}.`];
    return w.exercises.flatMap((e) => prescriptionError(e, `${e.exerciseId} (treino ${w.label})`) ?? []);
  });
}

const STEP_CHECKS: Readonly<Record<Exclude<WizardStep, 'all'>, (input: WizardInput) => string[]>> = {
  schedule: scheduleErrors,
  split: splitErrors,
  groups: groupErrors,
  exercises: exerciseErrors,
};

/**
 * Passo 1: 2 a 7 vezes e exatamente essa quantidade de dias marcados.
 * Passos 3–4: cada treino com pelo menos um grupo e um exercício, e cada
 * prescrição dentro de PRESCRIPTION_LIMITS (séries 1–20, repetições 1–100,
 * descanso 1–600 s).
 */
export function validateWizard(input: WizardInput, step: WizardStep): ValidationResult {
  const checks = step === 'all' ? Object.values(STEP_CHECKS) : [STEP_CHECKS[step]];
  const errors = checks.flatMap((check) => check(input));
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Exercícios do catálogo (não arquivados) só dos grupos escolhidos, agrupados por grupo. */
export function exercisesForGroups(
  catalog: readonly ExerciseDefinition[],
  groups: readonly MuscleGroup[],
): Partial<Record<MuscleGroup, ExerciseDefinition[]>> {
  const wanted = new Set(groups);
  const result: Partial<Record<MuscleGroup, ExerciseDefinition[]>> = {};
  for (const exercise of catalog) {
    if (exercise.archivedAt !== undefined) continue;
    const group = muscleGroupOf(exercise);
    if (group === undefined || !wanted.has(group)) continue;
    (result[group] ??= []).push(exercise);
  }
  return result;
}

/** Até `SUGGEST_PER_GROUP` da lista: primeiro um por equipamento, na ordem; depois completa na ordem. */
function pickForGroup(list: readonly ExerciseDefinition[]): ExerciseDefinition[] {
  const picked: ExerciseDefinition[] = [];
  const kinds = new Set<string>();
  for (const exercise of list) {
    if (picked.length === SUGGEST_PER_GROUP) break;
    const kind = equipmentKindOf(exercise);
    if (kinds.has(kind)) continue;
    kinds.add(kind);
    picked.push(exercise);
  }
  for (const exercise of list) {
    if (picked.length === SUGGEST_PER_GROUP) break;
    if (!picked.includes(exercise)) picked.push(exercise);
  }
  // Volta à ordem do catálogo.
  return list.filter((e) => picked.includes(e));
}

/** "Sugerir": 1 ou 2 exercícios por grupo, determinístico (mesma entrada ⇒ mesma sugestão). */
export function suggestExercises(catalog: readonly ExerciseDefinition[], groups: readonly MuscleGroup[]): PlanExercise[] {
  const byGroup = exercisesForGroups(catalog, groups);
  const seen = new Set<string>();
  const result: PlanExercise[] = [];
  for (const group of new Set(groups)) {
    for (const exercise of pickForGroup(byGroup[group] ?? [])) {
      if (seen.has(exercise.id)) continue;
      seen.add(exercise.id);
      result.push({ exerciseId: exercise.id, ...DEFAULT_PRESCRIPTION });
    }
  }
  return result;
}

/** Plano ativo com os dias A, B, C… e `allowedWeekdays` = dias marcados. */
export function buildPlanFromWizard(input: WizardInput, id: string, _nowUtc: IsoUtc): TrainingPlan {
  const check = validateWizard(input, 'all');
  if (!check.ok) throw new Error(check.errors.join(' '));
  const labels = splitLabels(input.splitSize);
  return {
    id,
    name: `Treino ${labels.join('')}`,
    revision: 1,
    days: input.workouts.map((w, i) => {
      const label = labels[i] ?? w.label;
      return { id: `${id}-dia-${label}`, label, exercises: w.exercises.map((e) => ({ ...e })) };
    }),
    allowedWeekdays: [...input.weekdays].sort((a, b) => a - b),
    isActive: true,
  };
}
