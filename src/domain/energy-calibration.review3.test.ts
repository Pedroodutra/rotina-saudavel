import { describe, expect, it } from 'vitest';
import type { WeightCondition } from './energy';
import { calibrate, dataNeeds, type CalibrationDay } from './energy-calibration';
import type { LocalDate } from './types';

/**
 * Revisão 3 (Sentinela): `dataNeeds` conta só as pesagens comparáveis (as que
 * `calibrate` usa), para não ficar `insufficient_data` com `needs: []`.
 */

const HOJE: LocalDate = '2026-03-28';

/** Dia `n` da janela de 28 dias (1 = o mais antigo, 28 = hoje). */
function diaN(n: number): LocalDate {
  return new Date(Date.UTC(2026, 2, n)).toISOString().slice(0, 10);
}

function janela(pesagens: ReadonlyArray<[number, number, WeightCondition]>): CalibrationDay[] {
  const dias: CalibrationDay[] = [];
  for (let n = 1; n <= 28; n += 1) {
    const d: CalibrationDay = { date: diaN(n), complete: true, intakeKcal: 2_000, formulaKcal: 2_000 };
    const p = pesagens.find(([dn]) => dn === n);
    if (p) {
      d.weightKg = p[1];
      d.weightCondition = p[2];
    }
    dias.push(d);
  }
  return dias;
}

describe('dataNeeds conta só pesagens comparáveis (revisão 3)', () => {
  const cenario = janela([
    [1, 80, 'fasting'],
    [8, 79.7, 'fasting'],
    [14, 79.4, 'fasting'],
    [18, 80.5, 'post_workout'],
  ]);

  it('3 em jejum + 1 depois do treino: insuficiente, mas pede mais 1 pesagem', () => {
    const r = calibrate(cenario, HOJE);
    expect(r.status).toBe('insufficient_data');
    expect(r.weighIns).toBe(3);
    expect(r.needs).toContainEqual({ kind: 'more_weigh_ins', remaining: 1 });
    expect(r.needs.length).toBeGreaterThan(0);
  });

  it('mais uma pesagem em jejum calibra', () => {
    const r = calibrate(janela([...[[1, 80], [8, 79.7], [14, 79.4], [20, 79.1]].map(([n, kg]) => [n, kg, 'fasting'] as [number, number, WeightCondition]), [18, 80.5, 'post_workout']]), HOJE);
    expect(r.status).toBe('calibrated');
    expect(r.needs.map((n) => n.kind)).not.toContain('more_weigh_ins');
  });

  it('pesagens avulsas de condições diferentes: cada uma ainda pode ganhar par', () => {
    // jejum, depois do treino e outra, 1 de cada: 0 comparáveis; 2 pesagens bastam (uma par para duas delas).
    const r = dataNeeds(
      janela([
        [1, 80, 'fasting'],
        [5, 80.5, 'post_workout'],
        [9, 80.2, 'other'],
      ]),
      HOJE,
      true,
    );
    expect(r).toContainEqual({ kind: 'more_weigh_ins', remaining: 2 });
  });

  it('espalhamento conta só as comparáveis', () => {
    // 4 em jejum nos dias 20–23 (3 dias) + 1 depois do treino no dia 1: faltam 7 dias.
    const r = calibrate(
      janela([
        [1, 80.5, 'post_workout'],
        [20, 80, 'fasting'],
        [21, 79.9, 'fasting'],
        [22, 79.9, 'fasting'],
        [23, 79.8, 'fasting'],
      ]),
      HOJE,
    );
    expect(r.status).toBe('insufficient_data');
    expect(r.needs).toContainEqual({ kind: 'spread_weigh_ins', daysRemaining: 7 });
  });
});
