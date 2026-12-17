import type { PlanExercise, SetLog, TrainingCarryover, TrainingDay, TrainingPlan, TrainingQueueState } from './types';

/**
 * Execução em qualquer ordem e exercícios que ficaram faltando (H20).
 * "Ciclo" = uma volta completa da fila (A, B, C). Identificado pelo
 * `advanceCount` do primeiro treino da volta.
 */

export interface ExerciseProgress {
  exerciseId: string;
  plannedSets: number;
  /** Séries de trabalho registradas na sessão (aquecimento não conta). */
  doneSets: number;
  /** true quando há pelo menos uma série de trabalho. */
  started: boolean;
  /** Veio de outro treino deste ciclo ("extra deste ciclo"). */
  extra: boolean;
}

export function exerciseProgress(
  exercises: readonly PlanExercise[],
  extras: readonly TrainingCarryover[],
  sets: readonly SetLog[],
): ExerciseProgress[] {
  const workSets = new Map<string, number>();
  for (const set of sets) {
    if (!set.isWarmup) workSets.set(set.exerciseId, (workSets.get(set.exerciseId) ?? 0) + 1);
  }
  const item = (exerciseId: string, plannedSets: number, extra: boolean): ExerciseProgress => {
    const doneSets = workSets.get(exerciseId) ?? 0;
    return { exerciseId, plannedSets, doneSets, started: doneSets > 0, extra };
  };
  return [
    ...exercises.map((e) => item(e.exerciseId, e.plannedSets, false)),
    ...extras.map((c) => item(c.exerciseId, c.planned.plannedSets, true)),
  ];
}

/** Exercícios do treino (inclusive extras) sem nenhuma série de trabalho. */
export function missingExercises(progress: readonly ExerciseProgress[]): string[] {
  return progress.filter((p) => !p.started).map((p) => p.exerciseId);
}

/** `advanceCount` do primeiro treino do ciclo a que a ocorrência `advanceCount` pertence. */
export function cycleStartOf(state: TrainingQueueState, plan: TrainingPlan, advanceCount: number): number {
  const size = plan.days.length;
  if (size === 0) return advanceCount;
  // A fila está no dia `nextDayIndex` no avanço `state.advanceCount`; cada avanço anda um dia.
  const offset = (state.nextDayIndex + advanceCount - state.advanceCount) % size;
  const dayIndex = (offset + size) % size;
  return advanceCount - dayIndex;
}

/**
 * Para onde um exercício faltante pode ir: os treinos que AINDA vêm neste ciclo,
 * depois do treino de origem. Nunca o próprio treino, nunca o próximo ciclo
 * (o último treino do ciclo não tem destino).
 */
export function carryoverTargets(plan: TrainingPlan, fromDayIndex: number): TrainingDay[] {
  if (!Number.isInteger(fromDayIndex) || fromDayIndex < 0) return [];
  return plan.days.slice(fromDayIndex + 1);
}

/** Extras pendentes para o treino `dayId` no ciclo atual (outros ciclos somem). */
export function extrasForDay(
  carryovers: readonly TrainingCarryover[],
  dayId: string,
  cycleStartAdvance: number,
): TrainingCarryover[] {
  return carryovers.filter(
    (c) => c.status === 'pending' && c.toDayId === dayId && c.cycleStartAdvance === cycleStartAdvance,
  );
}
