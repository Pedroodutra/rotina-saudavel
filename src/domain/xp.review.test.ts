import { describe, expect, it } from 'vitest';
import { weeklyAdherencePercent } from './xp';

/** Testes da revisão (Sentinela) de T-103. */
describe('weeklyAdherencePercent — revisão', () => {
  it('meta semanal 0 conta como "sem meta" (fora do numerador e do denominador)', () => {
    expect(
      weeklyAdherencePercent({
        plannedTrainings: 2,
        completedTrainings: 1,
        focusGoals: [{ weeklyTargetSeconds: 0, validSeconds: 0 }],
      }),
    ).toBe(50);
    expect(
      weeklyAdherencePercent({
        plannedTrainings: 0,
        completedTrainings: 0,
        focusGoals: [{ weeklyTargetSeconds: 0, validSeconds: 900 }],
      }),
    ).toBeNull();
  });

  it('arredonda para baixo: 199/200 ⇒ 99', () => {
    expect(weeklyAdherencePercent({ plannedTrainings: 200, completedTrainings: 199, focusGoals: [] })).toBe(99);
  });

  it('sem erro de ponto flutuante: 29/100 ⇒ 29', () => {
    expect(weeklyAdherencePercent({ plannedTrainings: 100, completedTrainings: 29, focusGoals: [] })).toBe(29);
  });
});
