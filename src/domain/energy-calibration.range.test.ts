import { describe, expect, it } from 'vitest';
import { K_BOUNDS, calibratedRange, type CalibratedResult, type InsufficientCalibration } from './energy-calibration';

/**
 * T-113 volta 2: faixa do gasto calibrado (H15 — "a margem de erro diminui
 * conforme w aumenta"; toda estimativa com margem).
 */

const FORMULA = { min: 1800, max: 2200, point: 2000 }; // ±10%

const INSUFICIENTE: InsufficientCalibration = {
  status: 'insufficient_data',
  w: 0,
  k: 1,
  multiplier: 1,
  validDays: 3,
  weighIns: 1,
  needs: [],
  modelVersion: 'energy-model@1',
};

/** Observado com ponto 2.200 e ±4% (mais estreito que a fórmula). */
function calibrado(w: number, k = 1.1, observed = { point: 2200, min: 2112, max: 2288 }): CalibratedResult {
  return {
    status: 'calibrated',
    w,
    k,
    multiplier: w * k + (1 - w),
    weightSlopeKgPerDay: -0.01,
    observedKcal: observed,
    validDays: 20,
    weighIns: 8,
    needs: [],
    modelVersion: 'energy-model@1',
  };
}

const rel = (r: { min: number; max: number; point: number }) => (r.max - r.min) / 2 / r.point;

describe('calibratedRange', () => {
  it('dados insuficientes: devolve a própria faixa da fórmula, sem limite de k', () => {
    const r = calibratedRange(FORMULA, INSUFICIENTE);
    expect(r).toMatchObject({
      min: 1800,
      max: 2200,
      point: 2000,
      kLimited: false,
    });
    expect(r.relativeMargin).toBeCloseTo(0.1, 10);
  });

  it('w = 0: igual à fórmula (centro e margem)', () => {
    const r = calibratedRange(FORMULA, calibrado(0));
    expect(r.point).toBeCloseTo(2000, 6);
    expect(r.min).toBeCloseTo(1800, 6);
    expect(r.max).toBeCloseTo(2200, 6);
  });

  it('w = 1: centro = fórmula × k e largura relativa = a do observado', () => {
    const r = calibratedRange(FORMULA, calibrado(1, 1.1));
    expect(r.point).toBeCloseTo(2200, 6);
    expect(rel(r)).toBeCloseTo(0.04, 10);
    expect(r.relativeMargin).toBeCloseTo(0.04, 10);
  });

  it('w intermediário: centro = ponto × multiplier; margem = média ponderada das margens relativas', () => {
    const cal = calibrado(0.5, 0.9, { point: 2000, min: 1812, max: 2247 });
    const r = calibratedRange(FORMULA, cal);
    expect(r.point).toBeCloseTo(2000 * cal.multiplier, 6);
    const esperado = 0.5 * 0.1 + 0.5 * ((2247 - 1812) / 2 / 2000);
    expect(rel(r)).toBeCloseTo(esperado, 10);
  });

  it('observado mais estreito: a margem relativa diminui conforme w aumenta', () => {
    const margens = [0, 0.25, 0.5, 0.75, 1].map((w) => calibratedRange(FORMULA, calibrado(w)).relativeMargin);
    for (let i = 1; i < margens.length; i++) expect(margens[i]).toBeLessThan(margens[i - 1] as number);
  });

  it('observado mais largo: a margem relativa não encolhe com w (cresce)', () => {
    const largo = { point: 2000, min: 1500, max: 2500 }; // ±25%
    const margens = [0, 0.5, 1].map((w) => calibratedRange(FORMULA, calibrado(w, 1, largo)).relativeMargin);
    expect(margens[1]).toBeGreaterThan(margens[0] as number);
    expect(margens[2]).toBeGreaterThan(margens[1] as number);
  });

  it('kLimited: verdadeiro quando k está em um dos limites de K_BOUNDS', () => {
    expect(calibratedRange(FORMULA, calibrado(0.6, K_BOUNDS.max)).kLimited).toBe(true);
    expect(calibratedRange(FORMULA, calibrado(0.6, K_BOUNDS.min)).kLimited).toBe(true);
    expect(calibratedRange(FORMULA, calibrado(0.6, 1.05)).kLimited).toBe(false);
  });

  it('nunca devolve mínimo negativo, mesmo com observado muito largo', () => {
    const r = calibratedRange(FORMULA, calibrado(1, 1, { point: 1000, min: -800, max: 2800 }));
    expect(r.min).toBeGreaterThanOrEqual(0);
  });
});
