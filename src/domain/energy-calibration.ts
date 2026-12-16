/**
 * Calibração adaptativa do gasto (D-E2, D-E4). Domínio puro.
 * Compara a ingestão informada (só dias marcados como completos) com a
 * tendência do peso para estimar o gasto observado, e combina com a fórmula
 * por um peso de confiança `w`. ρ (kcal/kg) é usado só retrospectivamente.
 */
import type { LocalDate } from './types';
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

/** Média móvel exponencial. */
export function ewma(_values: readonly number[], _alpha?: number): number[] {
  // SCAFFOLD: substituir em T-117
  throw new Error('não implementado');
}

/** Inclinação por mínimos quadrados de y sobre x (x em dias). */
export function linearSlope(_points: readonly { x: number; y: number }[]): number {
  // SCAFFOLD: substituir em T-117
  throw new Error('não implementado');
}

/** Calibração da janela que termina em `today` (inclusive). */
export function calibrate(_days: readonly CalibrationDay[], _today: LocalDate): CalibrationResult {
  // SCAFFOLD: substituir em T-117
  throw new Error('não implementado');
}

/** Próximos dados úteis a coletar, em ordem de impacto, em linguagem neutra na UI. */
export function dataNeeds(_days: readonly CalibrationDay[], _today: LocalDate, _profileComplete: boolean): DataNeed[] {
  // SCAFFOLD: substituir em T-117
  throw new Error('não implementado');
}
