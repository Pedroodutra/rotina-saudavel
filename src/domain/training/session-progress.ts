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
  _exercises: readonly PlanExercise[],
  _extras: readonly TrainingCarryover[],
  _sets: readonly SetLog[],
): ExerciseProgress[] {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** Exercícios do treino (inclusive extras) sem nenhuma série de trabalho. */
export function missingExercises(_progress: readonly ExerciseProgress[]): string[] {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** `advanceCount` do primeiro treino do ciclo a que a ocorrência `advanceCount` pertence. */
export function cycleStartOf(_state: TrainingQueueState, _plan: TrainingPlan, _advanceCount: number): number {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/**
 * Para onde um exercício faltante pode ir: os treinos que AINDA vêm neste ciclo,
 * depois do treino de origem. Nunca o próprio treino, nunca o próximo ciclo
 * (o último treino do ciclo não tem destino).
 */
export function carryoverTargets(_plan: TrainingPlan, _fromDayIndex: number): TrainingDay[] {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** Extras pendentes para o treino `dayId` no ciclo atual (outros ciclos somem). */
export function extrasForDay(
  _carryovers: readonly TrainingCarryover[],
  _dayId: string,
  _cycleStartAdvance: number,
): TrainingCarryover[] {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}
