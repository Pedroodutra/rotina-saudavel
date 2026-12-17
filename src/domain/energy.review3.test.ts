import { describe, expect, it } from 'vitest';
import { trainingSessionEnergy } from './energy';
import type { SetLog } from './training/types';

/** Revisão 3 (Sentinela): descanso medido não finito ⇒ volta ao intervalo entre registros. */

const EX = 'supino';
const T0 = Date.parse('2026-12-17T10:00:00.000Z');

function serie(segundos: number, extra: Partial<SetLog> = {}): SetLog {
  return {
    id: `s-${segundos}`,
    sessionId: 'sessao',
    exerciseId: EX,
    exerciseNameSnapshot: 'Supino',
    trackingModeSnapshot: 'weight_reps',
    setIndex: segundos,
    loadGrams: 40_000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: new Date(T0 + segundos * 1000).toISOString(),
    ...extra,
  };
}

function descanso(extra: Partial<SetLog>): number {
  // Intervalo 130 s − 30 s de trabalho = 100 s (abaixo do teto 2 × 90).
  return trainingSessionEnergy({
    sets: [serie(0, extra), serie(130)],
    secondsPerRepByExercise: { [EX]: 3 },
    plannedRestSecondsByExercise: { [EX]: 90 },
    bestE1rmGramsByExercise: {},
    weightKg: 80,
  }).restSeconds;
}

describe('descanso medido não finito (revisão 3)', () => {
  it.each([
    ['real NaN', { restActualSeconds: Number.NaN, restPlannedSeconds: 90 }],
    ['real infinito', { restActualSeconds: Number.POSITIVE_INFINITY, restPlannedSeconds: 90 }],
    ['planejado NaN', { restActualSeconds: 250, restPlannedSeconds: Number.NaN }],
    ['planejado infinito', { restActualSeconds: 250, restPlannedSeconds: Number.POSITIVE_INFINITY }],
    ['acréscimo NaN', { restActualSeconds: 250, restPlannedSeconds: 90, restAddedSeconds: Number.NaN }],
    ['acréscimo infinito', { restActualSeconds: 250, restPlannedSeconds: 90, restAddedSeconds: Number.POSITIVE_INFINITY }],
  ])('%s ⇒ usa o intervalo (100 s)', (_nome, extra) => {
    expect(descanso(extra)).toBe(100);
  });

  it('valores finitos continuam usando o medido', () => {
    expect(descanso({ restActualSeconds: 250, restPlannedSeconds: 90, restAddedSeconds: 0 })).toBe(250);
  });
});
