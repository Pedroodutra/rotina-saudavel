/**
 * Testes da revisão de T-117 (volta 3) e de T-108 no domínio:
 * - SE da inclinação inflado pela autocorrelação lag-1 dos resíduos (AR(1));
 * - guarda de `studentT95` para gl < 1;
 * - `calibrate(..., { profileComplete })` substitui a inferência por `formulaKcal`.
 */
import { describe, expect, it } from 'vitest';
import type { LocalDate } from './types';
import { localDateToDayNumber } from './time';
import {
  CALIBRATION_WINDOW_DAYS,
  RHO_KCAL_PER_KG,
  calibrate,
  slopeStandardError,
  linearSlope,
  studentT95,
  type CalibrationDay,
} from './energy-calibration';

const HOJE: LocalDate = '2026-03-31';
const INGESTAO = 2200;

function diasAtras(n: number): LocalDate {
  const [y = 0, m = 1, d = 1] = HOJE.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

/** 28 dias completos, pesagem nos dias em que `ruido(i)` é definido (i = 0 é o mais antigo). */
function serie(ruido: (i: number) => number | undefined): CalibrationDay[] {
  const dias: CalibrationDay[] = [];
  for (let i = 0; i < CALIBRATION_WINDOW_DAYS; i += 1) {
    const e = ruido(i);
    const day: CalibrationDay = { date: diasAtras(CALIBRATION_WINDOW_DAYS - 1 - i), complete: true, intakeKcal: INGESTAO, formulaKcal: 2000 };
    if (e !== undefined) day.weightKg = 80 - 0.05 * i + e;
    dias.push(day);
  }
  return dias;
}

/** Largura da faixa do observado SEM correção de autocorrelação (t·EP OLS). */
function larguraSemCorrecao(dias: readonly CalibrationDay[]): number {
  const pts = dias.flatMap((d) => (d.weightKg === undefined ? [] : [{ x: localDateToDayNumber(d.date), y: d.weightKg }]));
  const slope = linearSlope(pts);
  const margin = studentT95(pts.length - 2) * slopeStandardError(pts);
  const cantos = [slope - margin, slope + margin].flatMap((s) =>
    [RHO_KCAL_PER_KG.min, RHO_KCAL_PER_KG.max].map((rho) => INGESTAO - s * rho),
  );
  return Math.max(...cantos) - Math.min(...cantos);
}

function largura(dias: readonly CalibrationDay[]): number {
  const r = calibrate(dias, HOJE);
  if (r.status !== 'calibrated') throw new Error('pré-condição: calibrado');
  return r.observedKcal.max - r.observedKcal.min;
}

describe('revisão T-117 (3): ruído autocorrelacionado das pesagens', () => {
  it('ruído lento (água/glicogênio, ρ₁ alto) alarga a faixa além do t·EP OLS', () => {
    // Senoide de período 14 dias: resíduos vizinhos quase iguais (ρ₁ ≈ 0,9).
    const dias = serie((i) => 0.4 * Math.sin((2 * Math.PI * i) / 14));
    const semCorrecao = larguraSemCorrecao(dias);
    expect(largura(dias)).toBeGreaterThan(semCorrecao * 1.5);
  });

  it('a inflação é sqrt((1+ρ₁)/(1−ρ₁)) com ρ₁ limitado a 0,9 sobre a margem da inclinação', () => {
    const dias = serie((i) => 0.4 * Math.sin((2 * Math.PI * i) / 14));
    const pts = dias.flatMap((d) => (d.weightKg === undefined ? [] : [{ x: localDateToDayNumber(d.date), y: d.weightKg }]));
    const slope = linearSlope(pts);
    const residuos = pts.map((p) => p.y - (slope * p.x + (mean(pts.map((q) => q.y)) - slope * mean(pts.map((q) => q.x)))));
    let num = 0;
    let den = 0;
    residuos.forEach((e, i) => {
      den += e * e;
      const prev = residuos[i - 1];
      if (prev !== undefined) num += e * prev;
    });
    const rho = Math.min(0.9, Math.max(0, num / den));
    const margem = studentT95(pts.length - 2) * slopeStandardError(pts) * Math.sqrt((1 + rho) / (1 - rho));
    const r = calibrate(dias, HOJE);
    if (r.status !== 'calibrated') throw new Error('pré-condição: calibrado');
    expect(r.observedKcal.max).toBeCloseTo(INGESTAO - (slope - margem) * RHO_KCAL_PER_KG.max, 6);
  });

  it('ruído alternado (ρ₁ negativo) não estreita: faixa igual à OLS', () => {
    const dias = serie((i) => (i % 2 === 0 ? 0.3 : -0.3));
    expect(largura(dias)).toBeCloseTo(larguraSemCorrecao(dias), 6);
  });

  it('com menos de 6 pesagens não há correção', () => {
    const pesar = new Set([0, 6, 13, 20, 27]);
    const dias = serie((i) => (pesar.has(i) ? 0.4 * Math.sin((2 * Math.PI * i) / 40) : undefined));
    expect(largura(dias)).toBeCloseTo(larguraSemCorrecao(dias), 6);
  });
});

describe('revisão T-117 (3): studentT95 exige gl ≥ 1', () => {
  it('lança para gl < 1 ou não finito', () => {
    expect(() => studentT95(0)).toThrow();
    expect(() => studentT95(-1)).toThrow();
    expect(() => studentT95(Number.NaN)).toThrow();
    expect(studentT95(1)).toBeCloseTo(12.706, 3);
    expect(studentT95(100)).toBeCloseTo(1.96, 3);
  });
});

describe('revisão T-108 (1): profileComplete explícito', () => {
  const semFormula: CalibrationDay[] = [{ date: HOJE, complete: false }];
  const comFormula: CalibrationDay[] = [{ date: HOJE, complete: false, formulaKcal: 2000 }];

  it('profileComplete: true dispensa formulaKcal', () => {
    const r = calibrate(semFormula, HOJE, { profileComplete: true });
    expect(r.needs.map((n) => n.kind)).not.toContain('complete_profile');
    expect(r.needs[0]?.kind).toBe('weigh_in');
  });

  it('profileComplete: false vence a inferência por formulaKcal', () => {
    const r = calibrate(comFormula, HOJE, { profileComplete: false });
    expect(r.needs[0]?.kind).toBe('complete_profile');
  });

  it('sem a opção, a inferência por formulaKcal continua', () => {
    expect(calibrate(semFormula, HOJE).needs[0]?.kind).toBe('complete_profile');
    expect(calibrate(comFormula, HOJE).needs.map((n) => n.kind)).not.toContain('complete_profile');
  });
});

function mean(v: readonly number[]): number {
  return v.reduce((a, b) => a + b, 0) / v.length;
}
