/**
 * Calibração adaptativa do gasto (D-E2, D-E4). Domínio puro.
 * Compara a ingestão informada (só dias marcados como completos) com a
 * tendência do peso para estimar o gasto observado, e combina com a fórmula
 * por um peso de confiança `w`. ρ (kcal/kg) é usado só retrospectivamente.
 */
import type { LocalDate } from './types';
import { localDateToDayNumber } from './time';
import type { KcalRange } from './energy';

export const CALIBRATION_WINDOW_DAYS = 28;
export const MIN_VALID_DAYS = 14;
export const MIN_WEIGH_INS = 4;
export const K_BOUNDS = { min: 0.7, max: 1.3 } as const;
/** Densidade energética da variação de peso: ponto e faixa de incerteza. */
export const RHO_KCAL_PER_KG = { point: 7700, min: 5500, max: 9500 } as const;
export const EWMA_ALPHA = 0.1;

export interface CalibrationDay {
  date: LocalDate;
  /** Ingestão informada; só conta se `complete`. */
  intakeKcal?: number;
  complete: boolean;
  /** Gasto da fórmula (ponto) para esse dia, quando calculável. */
  formulaKcal?: number;
  /** Peso registrado nesse dia (kg), se houver. */
  weightKg?: number;
}

export type DataNeed =
  | { kind: 'weigh_in'; missingThisWeek: number }
  | { kind: 'mark_days_complete'; pendingDates: LocalDate[] }
  | { kind: 'more_valid_days'; remaining: number }
  | { kind: 'more_weigh_ins'; remaining: number }
  | { kind: 'complete_profile' };

export interface CalibrationResult {
  status: 'insufficient_data' | 'calibrated';
  validDays: number;
  weighIns: number;
  /** Confiança 0–1. */
  w: number;
  /** Fator limitado a K_BOUNDS (1 quando não há dados). */
  k: number;
  /** Tendência do peso suavizado, kg/dia. */
  weightSlopeKgPerDay?: number;
  observedKcal?: KcalRange & { point: number };
  /** Multiplicador final aplicado à fórmula: w·k + (1 − w). */
  multiplier: number;
  needs: DataNeed[];
  modelVersion: 'energy-model@1';
}

/** Média móvel exponencial (só para exibição da curva; não entra na inclinação). */
export function ewma(values: readonly number[], alpha: number = EWMA_ALPHA): number[] {
  const out: number[] = [];
  for (const v of values) {
    const prev = out[out.length - 1];
    out.push(prev === undefined ? v : alpha * v + (1 - alpha) * prev);
  }
  return out;
}

/** Inclinação por mínimos quadrados de y sobre x (x em dias). Menos de 2 x distintos → 0. */
export function linearSlope(points: readonly { x: number; y: number }[]): number {
  if (points.length < 2) return 0;
  const mx = mean(points.map((p) => p.x));
  const my = mean(points.map((p) => p.y));
  let num = 0;
  let den = 0;
  for (const { x, y } of points) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

const RECENT_DAYS = 7;
const WEIGH_INS_PER_WEEK = 2;
const MODEL_VERSION = 'energy-model@1' as const;

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Dias com data em [today − (size − 1), today]. */
function inLastDays(days: readonly CalibrationDay[], today: LocalDate, size: number): CalibrationDay[] {
  const end = localDateToDayNumber(today);
  const start = end - (size - 1);
  return days.filter((d) => {
    const n = localDateToDayNumber(d.date);
    return n >= start && n <= end;
  });
}

function isValid(d: CalibrationDay): d is CalibrationDay & { intakeKcal: number } {
  return d.complete && d.intakeKcal !== undefined;
}

function hasWeight(d: CalibrationDay): d is CalibrationDay & { weightKg: number } {
  return d.weightKg !== undefined;
}

/** Calibração da janela que termina em `today` (inclusive). */
export function calibrate(days: readonly CalibrationDay[], today: LocalDate): CalibrationResult {
  const window = inLastDays(days, today, CALIBRATION_WINDOW_DAYS);
  const valid = window.filter(isValid);
  const weighed = window.filter(hasWeight);
  const formulas = valid.flatMap((d) => (d.formulaKcal === undefined ? [] : [d.formulaKcal]));
  const base = {
    validDays: valid.length,
    weighIns: weighed.length,
    needs: dataNeeds(days, today, formulas.length > 0),
    modelVersion: MODEL_VERSION,
  };

  if (valid.length < MIN_VALID_DAYS || weighed.length < MIN_WEIGH_INS || formulas.length === 0) {
    return { ...base, status: 'insufficient_data', w: 0, k: 1, multiplier: 1 };
  }

  const slope = linearSlope(weighed.map((d) => ({ x: localDateToDayNumber(d.date), y: d.weightKg })));
  const intake = mean(valid.map((d) => d.intakeKcal));
  const observedAt = (rho: number) => intake - slope * rho;
  const atMin = observedAt(RHO_KCAL_PER_KG.min);
  const atMax = observedAt(RHO_KCAL_PER_KG.max);
  const observedKcal = {
    point: observedAt(RHO_KCAL_PER_KG.point),
    min: Math.min(atMin, atMax),
    max: Math.max(atMin, atMax),
  };

  const k = clamp(observedKcal.point / mean(formulas), K_BOUNDS.min, K_BOUNDS.max);
  const withIntake = window.filter((d) => d.intakeKcal !== undefined).length;
  const completeFraction = withIntake === 0 ? 0 : valid.length / withIntake;
  const w = clamp(Math.min(1, valid.length / CALIBRATION_WINDOW_DAYS) * completeFraction, 0, 1);

  return {
    ...base,
    status: 'calibrated',
    w,
    k,
    weightSlopeKgPerDay: slope,
    observedKcal,
    multiplier: w * k + (1 - w),
  };
}

/** Próximos dados úteis a coletar, em ordem de impacto, em linguagem neutra na UI. */
export function dataNeeds(days: readonly CalibrationDay[], today: LocalDate, profileComplete: boolean): DataNeed[] {
  const needs: DataNeed[] = [];
  if (!profileComplete) needs.push({ kind: 'complete_profile' });

  const recent = inLastDays(days, today, RECENT_DAYS);
  const missingThisWeek = WEIGH_INS_PER_WEEK - recent.filter(hasWeight).length;
  if (missingThisWeek > 0) needs.push({ kind: 'weigh_in', missingThisWeek });

  const pendingDates = recent
    .filter((d) => !d.complete && d.intakeKcal !== undefined)
    .map((d) => d.date)
    .sort();
  if (pendingDates.length > 0) needs.push({ kind: 'mark_days_complete', pendingDates });

  const window = inLastDays(days, today, CALIBRATION_WINDOW_DAYS);
  const missingDays = MIN_VALID_DAYS - window.filter(isValid).length;
  if (missingDays > 0) needs.push({ kind: 'more_valid_days', remaining: missingDays });
  const missingWeighIns = MIN_WEIGH_INS - window.filter(hasWeight).length;
  if (missingWeighIns > 0) needs.push({ kind: 'more_weigh_ins', remaining: missingWeighIns });

  return needs;
}
