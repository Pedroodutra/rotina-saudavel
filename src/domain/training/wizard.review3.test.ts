import { describe, expect, it } from 'vitest';
import type { PlanExercise } from './types';
import {
  DEFAULT_PRESCRIPTION,
  PRESCRIPTION_LIMITS,
  buildPlanFromWizard,
  validateWizard,
  type WizardInput,
} from './wizard';

/** Revisão 3 (Sentinela): limites da prescrição do assistente (séries 1–20, repetições 1–100, descanso 1–600 s). */

function com(ajuste: Partial<PlanExercise>): WizardInput {
  return {
    timesPerWeek: 2,
    weekdays: [1, 4],
    splitSize: 1,
    workouts: [{ label: 'A', groups: ['peito'], exercises: [{ exerciseId: 'supino', ...DEFAULT_PRESCRIPTION, ...ajuste }] }],
  };
}

describe('limites da prescrição (revisão 3)', () => {
  it('os limites são os combinados', () => {
    expect(PRESCRIPTION_LIMITS).toEqual({ sets: { min: 1, max: 20 }, reps: { min: 1, max: 100 }, restSeconds: { min: 1, max: 600 } });
  });

  it.each([
    [{ plannedSets: 1 }],
    [{ plannedSets: 20 }],
    [{ repMin: 1, repMax: 1 }],
    [{ repMin: 100, repMax: 100 }],
    [{ restSeconds: 1 }],
    [{ restSeconds: 600 }],
  ])('aceita os extremos %o', (ajuste) => {
    expect(validateWizard(com(ajuste), 'exercises')).toEqual({ ok: true });
  });

  it.each([
    [{ plannedSets: 0 }, /séries.*1 a 20/i],
    [{ plannedSets: 21 }, /séries.*1 a 20/i],
    [{ plannedSets: 2.5 }, /séries.*1 a 20/i],
    [{ repMin: 0, repMax: 0 }, /repetições.*1 a 100/i],
    [{ repMin: 101, repMax: 101 }, /repetições.*1 a 100/i],
    [{ repMin: 12, repMax: 8 }, /repetições/i],
    [{ restSeconds: 0 }, /descanso.*1 a 600/i],
    [{ restSeconds: 601 }, /descanso.*1 a 600/i],
    [{ restSeconds: Number.NaN }, /descanso.*1 a 600/i],
  ])('recusa %o com mensagem clara', (ajuste, mensagem) => {
    const r = validateWizard(com(ajuste), 'exercises');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(mensagem);
    expect(validateWizard(com(ajuste), 'all').ok).toBe(false);
    expect(() => buildPlanFromWizard(com(ajuste), 'p', '2026-12-17T12:00:00.000Z')).toThrow();
  });
});
