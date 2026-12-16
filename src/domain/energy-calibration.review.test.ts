/**
 * Testes da revisão de T-117 (volta 2): um por correção.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { LocalDate } from './types';
import type { KcalRange } from './energy';
import {
  CALIBRATION_WINDOW_DAYS,
  MIN_WEIGH_IN_SPAN_DAYS,
  RHO_KCAL_PER_KG,
  calibrate,
  type CalibrationDay,
  type CalibrationResult,
} from './energy-calibration';

const HOJE: LocalDate = '2026-03-31';

function diasAtras(n: number): LocalDate {
  const [y = 0, m = 1, d = 1] = HOJE.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

function dia(n: number, extra: Partial<CalibrationDay> = {}): CalibrationDay {
  return { date: diasAtras(n), complete: false, formulaKcal: 2000, ...extra };
}

/** 28 dias completos com ingestão dada; pesagem a cada 7 dias (span 21). */
function janela(ingestao: number, pesarDia: (n: number) => boolean = (n) => n % 7 === 0): CalibrationDay[] {
  const dias: CalibrationDay[] = [];
  for (let n = CALIBRATION_WINDOW_DAYS - 1; n >= 0; n -= 1) {
    dias.push(dia(n, { intakeKcal: ingestao, complete: true, ...(pesarDia(n) ? { weightKg: 70 } : {}) }));
  }
  return dias;
}

describe('revisão 1: perfil completo por qualquer dia da janela com formulaKcal', () => {
  it('usuário novo com fórmula calculável e nenhum dia marcado não recebe complete_profile', () => {
    const dias = [dia(2), dia(1), dia(0)]; // sem ingestão, sem marca, com formulaKcal
    const r = calibrate(dias, HOJE);
    expect(r.status).toBe('insufficient_data');
    expect(r.needs.map((n) => n.kind)).not.toContain('complete_profile');
  });
});

describe('revisão 2: pesagens precisam cobrir pelo menos MIN_WEIGH_IN_SPAN_DAYS dias', () => {
  it('constante é 10 dias', () => {
    expect(MIN_WEIGH_IN_SPAN_DAYS).toBe(10);
  });

  it('4 pesagens em 4 dias seguidos não calibram e pedem espalhar as pesagens', () => {
    const r = calibrate(janela(2400, (n) => n <= 3), HOJE);
    expect(r.weighIns).toBe(4);
    expect(r.status).toBe('insufficient_data');
    expect(r.multiplier).toBe(1);
    expect(r.needs).toContainEqual({ kind: 'spread_weigh_ins', daysRemaining: 7 });
  });

  it('pesagens cobrindo exatamente 10 dias já calibram', () => {
    const r = calibrate(janela(2400, (n) => [0, 3, 6, 10].includes(n)), HOJE);
    expect(r.status).toBe('calibrated');
    expect(r.needs.map((n) => n.kind)).not.toContain('spread_weigh_ins');
  });
});

describe('revisão 3: a faixa do observado inclui o ruído da inclinação', () => {
  it('min/max combinam ±t·EP da inclinação com ρ 5.500–9.500', () => {
    const ruido = [0.3, -0.2, 0.1, -0.4, 0.2, 0];
    const xs = [27, 22, 17, 12, 6, 0]; // dias atrás
    const pesos = xs.map((n, i) => 80 - 0.05 * (27 - n) + (ruido[i] ?? 0));
    const dias = janela(2000, () => false).map((d) => {
      const i = xs.findIndex((n) => diasAtras(n) === d.date);
      return i >= 0 ? { ...d, weightKg: pesos[i] ?? NaN } : d;
    });
    const r = calibrate(dias, HOJE);
    expect(r.status).toBe('calibrated');

    // referência OLS em dias (x crescente = mais recente)
    const pts = xs.map((n, i) => ({ x: 27 - n, y: pesos[i] ?? NaN }));
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const s = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx;
    const ssr = pts.reduce((a, p) => a + (p.y - (my + s * (p.x - mx))) ** 2, 0);
    const se = Math.sqrt(ssr / (pts.length - 2) / sxx);
    const t = 2.776; // Student 95%, 4 gl
    const cantos = [s - t * se, s + t * se].flatMap((sl) =>
      [RHO_KCAL_PER_KG.min, RHO_KCAL_PER_KG.max].map((rho) => 2000 - sl * rho),
    );

    expect(r.weightSlopeKgPerDay).toBeCloseTo(s, 10);
    expect(r.observedKcal?.min).toBeCloseTo(Math.min(...cantos), 6);
    expect(r.observedKcal?.max).toBeCloseTo(Math.max(...cantos), 6);
    expect(r.observedKcal?.min).toBeLessThan(2000 - s * RHO_KCAL_PER_KG.min);
  });
});

describe('revisão 4: um item por data, o último vence', () => {
  it('datas repetidas contam uma vez e usam o último item', () => {
    const r = calibrate([...janela(3000), ...janela(2400)], HOJE);
    expect(r.validDays).toBe(28);
    expect(r.weighIns).toBe(4);
    expect(r.observedKcal?.point).toBeCloseTo(2400, 6);
    expect(r.k).toBeCloseTo(1.2, 10);
  });
});

describe('revisão 5: valores não finitos e fórmula ≤ 0 contam como ausentes', () => {
  it('weightKg NaN não é pesagem e intakeKcal infinito não é dia válido', () => {
    const dias = janela(2400).map((d, i) => {
      if (i === 1 || i === 2) return { ...d, weightKg: NaN };
      if (i === 3) return { ...d, intakeKcal: Infinity };
      return d;
    });
    const r = calibrate(dias, HOJE);
    expect(r.weighIns).toBe(4);
    expect(r.validDays).toBe(27);
    expect(r.status).toBe('calibrated');
    expect(r.k).toBeCloseTo(1.2, 10);
  });

  it('formulaKcal 0 ou NaN em todos os dias equivale a perfil incompleto', () => {
    const dias = janela(2400).map((d, i) => ({ ...d, formulaKcal: i % 2 === 0 ? 0 : NaN }));
    const r = calibrate(dias, HOJE);
    expect(r.status).toBe('insufficient_data');
    expect(r.needs[0]).toEqual({ kind: 'complete_profile' });
  });
});

describe('revisão 6: CalibrationResult é união discriminada por status', () => {
  it('calibrated garante observedKcal e inclinação; insufficient_data não os tem', () => {
    const r: CalibrationResult = calibrate(janela(2400), HOJE);
    if (r.status === 'calibrated') {
      expectTypeOf(r.observedKcal).toEqualTypeOf<KcalRange & { point: number }>();
      expectTypeOf(r.weightSlopeKgPerDay).toEqualTypeOf<number>();
    }
    const vazio = calibrate([], HOJE);
    expect(vazio.observedKcal).toBeUndefined();
    expect(vazio.weightSlopeKgPerDay).toBeUndefined();
  });
});
