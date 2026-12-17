/**
 * Calibração adaptativa do gasto (D-E2, D-E4). Domínio puro.
 * Compara a ingestão informada (só dias marcados como completos) com a
 * tendência do peso para estimar o gasto observado, e combina com a fórmula
 * por um peso de confiança `w`. ρ (kcal/kg) é usado só retrospectivamente.
 *
 * Entrada: no máximo um `CalibrationDay` por data. Se a mesma data vier
 * repetida, o último item da lista vence. Valores não finitos (NaN, ±∞) em
 * `intakeKcal`, `weightKg` e `formulaKcal` são tratados como ausentes, assim
 * como `formulaKcal ≤ 0`.
 */
import type { LocalDate } from './types';
import { localDateToDayNumber } from './time';
import type { KcalRange, WeightCondition } from './energy';

export const CALIBRATION_WINDOW_DAYS = 28;
export const MIN_VALID_DAYS = 14;
export const MIN_WEIGH_INS = 4;
/**
 * Distância mínima, em dias, entre a primeira e a última pesagem da janela.
 * Pesagens concentradas em poucos dias medem flutuação de água, não tendência.
 */
export const MIN_WEIGH_IN_SPAN_DAYS = 10;
export const K_BOUNDS = { min: 0.7, max: 1.3 } as const;
/** Densidade energética da variação de peso: ponto e faixa de incerteza. */
export const RHO_KCAL_PER_KG = { point: 7700, min: 5500, max: 9500 } as const;
export const EWMA_ALPHA = 0.1;

export interface CalibrationDay {
  date: LocalDate;
  /** Ingestão informada; só conta se `complete`. */
  intakeKcal?: number;
  complete: boolean;
  /**
   * Gasto da fórmula (ponto) para esse dia. Quem chama (T-108) preenche este
   * campo sempre que o perfil permite calcular a fórmula, mesmo em dias sem
   * ingestão ou não marcados como completos: a presença de `formulaKcal` em
   * qualquer dia da janela é o que indica perfil completo.
   */
  formulaKcal?: number;
  /** Peso registrado nesse dia (kg), se houver. */
  weightKg?: number;
  /**
   * Condição dessa pesagem (H24). Só pesagens na mesma condição são comparadas:
   * cada condição tem o seu intercepto, e a inclinação é comum. Ausente = sem
   * condição (pesagens antigas formam um grupo só).
   */
  weightCondition?: WeightCondition;
}

export type DataNeed =
  | { kind: 'weigh_in'; missingThisWeek: number }
  | { kind: 'mark_days_complete'; pendingDates: LocalDate[] }
  | { kind: 'more_valid_days'; remaining: number }
  | { kind: 'more_weigh_ins'; remaining: number }
  /** Há pesagens suficientes, mas cobrem menos de MIN_WEIGH_IN_SPAN_DAYS dias. */
  | { kind: 'spread_weigh_ins'; daysRemaining: number }
  | { kind: 'complete_profile' };

interface CalibrationBase {
  validDays: number;
  weighIns: number;
  needs: DataNeed[];
  modelVersion: 'energy-model@1';
}

export interface InsufficientCalibration extends CalibrationBase {
  status: 'insufficient_data';
  w: 0;
  k: 1;
  multiplier: 1;
  weightSlopeKgPerDay?: undefined;
  observedKcal?: undefined;
}

export interface CalibratedResult extends CalibrationBase {
  status: 'calibrated';
  /** Confiança 0–1. */
  w: number;
  /** Fator limitado a K_BOUNDS. */
  k: number;
  /** Tendência do peso (regressão sobre as pesagens brutas, um intercepto por condição), kg/dia. */
  weightSlopeKgPerDay: number;
  /**
   * Gasto observado. A faixa combina a incerteza de ρ (RHO_KCAL_PER_KG) com o
   * ruído da inclinação (± t·EP, t de Student 95% para n − 2 graus de liberdade,
   * EP inflado pela autocorrelação lag-1 dos resíduos; ver `autocorrelationInflation`).
   */
  observedKcal: KcalRange & { point: number };
  /** Multiplicador final aplicado à fórmula: w·k + (1 − w). */
  multiplier: number;
}

export type CalibrationResult = InsufficientCalibration | CalibratedResult;

/** Média móvel exponencial (só para exibição da curva; não entra na inclinação). */
export function ewma(values: readonly number[], alpha: number = EWMA_ALPHA): number[] {
  const out: number[] = [];
  for (const v of values) {
    const prev = out[out.length - 1];
    out.push(prev === undefined ? v : alpha * v + (1 - alpha) * prev);
  }
  return out;
}

interface LinearFit {
  slope: number;
  /** Erro padrão da inclinação: sqrt(SSR / (n − 2) / Σ(x − x̄)²); 0 se n < 3. */
  slopeStandardError: number;
}

function linearFit(points: readonly { x: number; y: number }[]): LinearFit {
  if (points.length < 2) return { slope: 0, slopeStandardError: 0 };
  const mx = mean(points.map((p) => p.x));
  const my = mean(points.map((p) => p.y));
  let num = 0;
  let den = 0;
  for (const { x, y } of points) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  if (den === 0) return { slope: 0, slopeStandardError: 0 };
  const slope = num / den;
  if (points.length < 3) return { slope, slopeStandardError: 0 };
  let ssr = 0;
  for (const { x, y } of points) ssr += (y - (my + slope * (x - mx))) ** 2;
  return { slope, slopeStandardError: Math.sqrt(ssr / (points.length - 2) / den) };
}

interface Point {
  x: number;
  y: number;
}

/**
 * Mínimos quadrados com um intercepto por grupo e inclinação comum: cada grupo é
 * centrado na própria média. Com um grupo só, faz exatamente as mesmas contas de
 * `linearFit` (mesmo resultado, bit a bit). Graus de liberdade: n − grupos − 1.
 */
function groupedLinearFit(groups: readonly (readonly Point[])[]): LinearFit {
  if (groups.length === 1) return linearFit(groups[0] ?? []);
  const centered = groups.map((g) => ({ points: g, mx: mean(g.map((p) => p.x)), my: mean(g.map((p) => p.y)) }));
  let num = 0;
  let den = 0;
  for (const { points, mx, my } of centered) {
    for (const { x, y } of points) {
      num += (x - mx) * (y - my);
      den += (x - mx) ** 2;
    }
  }
  if (den === 0) return { slope: 0, slopeStandardError: 0 };
  const slope = num / den;
  const df = groupedDegreesOfFreedom(groups);
  if (df < 1) return { slope, slopeStandardError: 0 };
  let ssr = 0;
  for (const { points, mx, my } of centered) {
    for (const { x, y } of points) ssr += (y - (my + slope * (x - mx))) ** 2;
  }
  return { slope, slopeStandardError: Math.sqrt(ssr / df / den) };
}

function groupedDegreesOfFreedom(groups: readonly (readonly Point[])[]): number {
  return groups.reduce((n, g) => n + g.length, 0) - groups.length - 1;
}

/** Inclinação por mínimos quadrados de y sobre x (x em dias). Menos de 2 x distintos → 0. */
export function linearSlope(points: readonly { x: number; y: number }[]): number {
  return linearFit(points).slope;
}

/** Erro padrão da inclinação OLS a partir dos resíduos. Menos de 3 pontos ou x constante → 0. */
export function slopeStandardError(points: readonly { x: number; y: number }[]): number {
  return linearFit(points).slopeStandardError;
}

/** t de Student bicaudal 95% para gl = 1..30 (índice gl − 1). */
const STUDENT_T_95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
  2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086,
  2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
] as const;
/** Aproximação normal acima de 30 graus de liberdade. */
const STUDENT_T_95_LARGE = 1.96;

/** Quantil t de Student bicaudal 95% para `df` graus de liberdade (df ≥ 1; senão lança). */
export function studentT95(df: number): number {
  if (!Number.isFinite(df) || df < 1) throw new RangeError(`studentT95: graus de liberdade inválidos (${df}); exige gl ≥ 1.`);
  return STUDENT_T_95[Math.floor(df) - 1] ?? STUDENT_T_95_LARGE;
}

/** Mínimo de pesagens para estimar a autocorrelação lag-1 dos resíduos. */
const MIN_POINTS_FOR_AUTOCORRELATION = 6;
/** Teto de ρ₁: acima disso a inflação explode (ρ₁ = 0,9 ⇒ ×√19 ≈ 4,36). */
const MAX_LAG1_AUTOCORRELATION = 0.9;

/**
 * Fator que multiplica o erro padrão OLS da inclinação quando os resíduos têm
 * ruído autocorrelacionado (água/glicogênio fazem pesagens vizinhas errarem
 * para o mesmo lado). Modela o ruído como AR(1) e usa o ajuste de n efetivo:
 *
 *   n_ef = n · (1 − ρ₁) / (1 + ρ₁)  ⇒  EP_ajustado = EP_OLS · sqrt((1 + ρ₁) / (1 − ρ₁))
 *
 * com ρ₁ = Σ eₜ·eₜ₋₁ / Σ eₜ² (resíduos em ordem de data). Fonte: aproximação
 * clássica de tamanho de amostra efetivo para séries AR(1) (Bayley & Hammersley,
 * 1946; Wilks, "Statistical Methods in the Atmospheric Sciences", seção sobre
 * "effective sample size"; Bretherton et al., J. Climate 12, 1999).
 * Pesagens com espaçamento irregular são tratadas como consecutivas (lag-1 em
 * ordem de data). Só com n ≥ 6; ρ₁ limitado a [0; 0,9] (ρ₁ negativo nunca estreita
 * a faixa). Os graus de liberdade do t continuam n − 2.
 */
function autocorrelationInflation(groups: readonly (readonly Point[])[], slope: number): number {
  const total = groups.reduce((n, g) => n + g.length, 0);
  if (total < MIN_POINTS_FOR_AUTOCORRELATION) return 1;
  // Resíduo de cada pesagem em relação à reta do seu grupo; depois, em ordem de data.
  const withResidual = groups.flatMap((g) => {
    const ordered = [...g].sort((a, b) => a.x - b.x);
    const mx = mean(ordered.map((p) => p.x));
    const my = mean(ordered.map((p) => p.y));
    return ordered.map((p) => ({ x: p.x, e: p.y - (my + slope * (p.x - mx)) }));
  });
  const residuals = (groups.length === 1 ? withResidual : withResidual.sort((a, b) => a.x - b.x)).map((r) => r.e);
  let num = 0;
  let den = 0;
  residuals.forEach((e, i) => {
    den += e * e;
    const prev = residuals[i - 1];
    if (prev !== undefined) num += e * prev;
  });
  if (den === 0) return 1;
  const rho1 = clamp(num / den, 0, MAX_LAG1_AUTOCORRELATION);
  return Math.sqrt((1 + rho1) / (1 - rho1));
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

/** Um item por data (o último vence), sem valores não finitos nem fórmula ≤ 0. */
function normalize(days: readonly CalibrationDay[]): CalibrationDay[] {
  const byDate = new Map<LocalDate, CalibrationDay>();
  for (const d of days) {
    const clean: CalibrationDay = { date: d.date, complete: d.complete };
    if (d.intakeKcal !== undefined && Number.isFinite(d.intakeKcal)) clean.intakeKcal = d.intakeKcal;
    if (d.weightKg !== undefined && Number.isFinite(d.weightKg)) {
      clean.weightKg = d.weightKg;
      if (d.weightCondition !== undefined) clean.weightCondition = d.weightCondition;
    }
    if (d.formulaKcal !== undefined && Number.isFinite(d.formulaKcal) && d.formulaKcal > 0) {
      clean.formulaKcal = d.formulaKcal;
    }
    byDate.delete(d.date);
    byDate.set(d.date, clean);
  }
  return [...byDate.values()];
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

/** Grupo de comparação da pesagem: a condição, ou "sem condição". */
function conditionKey(d: CalibrationDay): string {
  return d.weightCondition ?? '';
}

/**
 * Pesagens que entram na regressão, por condição (na ordem em que aparecem).
 * Uma condição com uma única pesagem não entra: sem outra para comparar, só
 * mediria o próprio intercepto.
 */
function comparableWeighIns(weighed: readonly (CalibrationDay & { weightKg: number })[]): Array<Array<CalibrationDay & { weightKg: number }>> {
  const groups = new Map<string, Array<CalibrationDay & { weightKg: number }>>();
  for (const d of weighed) {
    const key = conditionKey(d);
    const group = groups.get(key);
    if (group) group.push(d);
    else groups.set(key, [d]);
  }
  return [...groups.values()].filter((g) => g.length >= 2);
}

function formulaOf(d: CalibrationDay): number[] {
  return d.formulaKcal === undefined ? [] : [d.formulaKcal];
}

/** Dias entre a primeira e a última pesagem (0 com menos de 2). */
function weighInSpanDays(weighed: readonly CalibrationDay[]): number {
  if (weighed.length < 2) return 0;
  const ns = weighed.map((d) => localDateToDayNumber(d.date));
  return Math.max(...ns) - Math.min(...ns);
}

export interface CalibrateOptions {
  /**
   * Perfil completo (altura, ano de nascimento, sexo e nível de atividade) em
   * algum dia da janela. Quando informado, substitui a inferência pela presença
   * de `formulaKcal`, que depende também de haver peso.
   */
  profileComplete?: boolean;
}

/**
 * Calibração da janela que termina em `today` (inclusive). Sem
 * `options.profileComplete`, o perfil é considerado completo quando algum dia
 * da janela tem `formulaKcal`.
 */
export function calibrate(
  days: readonly CalibrationDay[],
  today: LocalDate,
  options: CalibrateOptions = {},
): CalibrationResult {
  const window = inLastDays(normalize(days), today, CALIBRATION_WINDOW_DAYS);
  const valid = window.filter(isValid);
  const weighedGroups = comparableWeighIns(window.filter(hasWeight));
  const weighed = weighedGroups.flat();
  const windowFormulas = window.flatMap(formulaOf);
  const validFormulas = valid.flatMap(formulaOf);
  const formulas = validFormulas.length > 0 ? validFormulas : windowFormulas;
  const base = {
    validDays: valid.length,
    weighIns: weighed.length,
    needs: dataNeeds(days, today, options.profileComplete ?? windowFormulas.length > 0),
    modelVersion: MODEL_VERSION,
  };

  if (
    valid.length < MIN_VALID_DAYS ||
    weighed.length < MIN_WEIGH_INS ||
    weighInSpanDays(weighed) < MIN_WEIGH_IN_SPAN_DAYS ||
    formulas.length === 0
  ) {
    return { ...base, status: 'insufficient_data', w: 0, k: 1, multiplier: 1 };
  }

  const groups = weighedGroups.map((g) => g.map((d) => ({ x: localDateToDayNumber(d.date), y: d.weightKg })));
  const { slope, slopeStandardError: se } = groupedLinearFit(groups);
  const slopeMargin = studentT95(groupedDegreesOfFreedom(groups)) * se * autocorrelationInflation(groups, slope);
  const intake = mean(valid.map((d) => d.intakeKcal));
  const observedAt = (s: number, rho: number) => intake - s * rho;
  // O observado é bilinear em (inclinação, ρ): os extremos estão nos cantos.
  const corners = [slope - slopeMargin, slope + slopeMargin].flatMap((s) =>
    [RHO_KCAL_PER_KG.min, RHO_KCAL_PER_KG.max].map((rho) => observedAt(s, rho)),
  );
  const observedKcal = {
    point: observedAt(slope, RHO_KCAL_PER_KG.point),
    min: Math.min(...corners),
    max: Math.max(...corners),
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

/**
 * Próximos dados úteis a coletar, em ordem de impacto, em linguagem neutra na UI.
 * Aplica a mesma normalização de `calibrate` (um item por data, último vence).
 */
export function dataNeeds(days: readonly CalibrationDay[], today: LocalDate, profileComplete: boolean): DataNeed[] {
  const clean = normalize(days);
  const needs: DataNeed[] = [];
  if (!profileComplete) needs.push({ kind: 'complete_profile' });

  const recent = inLastDays(clean, today, RECENT_DAYS);
  const missingThisWeek = WEIGH_INS_PER_WEEK - recent.filter(hasWeight).length;
  if (missingThisWeek > 0) needs.push({ kind: 'weigh_in', missingThisWeek });

  const pendingDates = recent
    .filter((d) => !d.complete && d.intakeKcal !== undefined)
    .map((d) => d.date)
    .sort();
  if (pendingDates.length > 0) needs.push({ kind: 'mark_days_complete', pendingDates });

  const window = inLastDays(clean, today, CALIBRATION_WINDOW_DAYS);
  const missingDays = MIN_VALID_DAYS - window.filter(isValid).length;
  if (missingDays > 0) needs.push({ kind: 'more_valid_days', remaining: missingDays });
  // Conta só as pesagens comparáveis (as mesmas que `calibrate` usa). Uma
  // condição com uma única pesagem ainda não conta, mas basta mais uma nela para
  // as duas entrarem: o pedido é o mínimo de pesagens novas na mesma condição.
  const all = window.filter(hasWeight);
  const weighed = comparableWeighIns(all).flat();
  const singletons = new Set(all.map(conditionKey)).size - new Set(weighed.map(conditionKey)).size;
  const deficit = MIN_WEIGH_INS - weighed.length;
  if (deficit > 0) {
    const remaining = Math.max(Math.ceil(deficit / 2), deficit - singletons);
    needs.push({ kind: 'more_weigh_ins', remaining });
  } else {
    const missingSpan = MIN_WEIGH_IN_SPAN_DAYS - weighInSpanDays(weighed);
    if (missingSpan > 0) needs.push({ kind: 'spread_weigh_ins', daysRemaining: missingSpan });
  }

  return needs;
}

/** Faixa de gasto com ponto central (fórmula do dia ou calibrada). */
export interface PointRange extends KcalRange {
  point: number;
}

export interface CalibratedRange extends PointRange {
  /** Meia-largura relativa da faixa: (max − min) / 2 / point. */
  relativeMargin: number;
  /** `true` quando `k` ficou num dos limites de K_BOUNDS (o observado puxava além). */
  kLimited: boolean;
}

/** Meia-largura relativa de uma faixa; não finita ou ponto ≤ 0 ⇒ `undefined`. */
function relativeMarginOf(range: PointRange): number | undefined {
  const rel = (range.max - range.min) / 2 / range.point;
  return range.point > 0 && Number.isFinite(rel) && rel >= 0 ? rel : undefined;
}

/**
 * Faixa do gasto calibrado a partir da faixa da fórmula do dia (H15: toda
 * estimativa com margem; a margem acompanha a confiança `w`).
 *
 * - Dados insuficientes: devolve a própria faixa da fórmula.
 * - Calibrado: centro = ponto da fórmula × `multiplier` (= w·k + 1 − w) e
 *   margem relativa = (1 − w)·margem relativa da fórmula + w·margem relativa
 *   do observado, com margem relativa = (max − min) / 2 / ponto.
 *
 * A margem NÃO encolhe só porque `w` cresce: ela é uma média ponderada das
 * duas margens relativas, então só diminui com `w` quando o observado é mais
 * estreito que a fórmula (o que acontece com mais pesagens e mais dias válidos,
 * pois o ruído da inclinação cai). Se o observado for mais largo, a margem
 * calibrada cresce com `w` — e é isso que deve ser mostrado.
 *
 * Margem relativa limitada a [0; 1] (o mínimo nunca fica negativo). Faixa da
 * fórmula inválida (ponto ≤ 0 ou não finito) volta sem calibração.
 */
export function calibratedRange(formula: PointRange, cal: CalibrationResult): CalibratedRange {
  const formulaRel = relativeMarginOf(formula);
  if (cal.status !== 'calibrated' || formulaRel === undefined) {
    return {
      min: formula.min,
      max: formula.max,
      point: formula.point,
      relativeMargin: formulaRel ?? 0,
      kLimited: false,
    };
  }
  const w = clamp(cal.w, 0, 1);
  // A faixa do observado é assimétrica (vem de ρ entre 5.500 e 9.500 kcal/kg);
  // aqui ela é reduzida a uma meia-largura média, (max − min) / 2 / ponto — uma
  // simplificação aceitável porque a tela a apresenta como "faixa aproximada".
  const observedRel = relativeMarginOf(cal.observedKcal) ?? formulaRel;
  const relativeMargin = clamp((1 - w) * formulaRel + w * observedRel, 0, 1);
  const point = formula.point * cal.multiplier;
  return {
    point,
    min: point * (1 - relativeMargin),
    max: point * (1 + relativeMargin),
    relativeMargin,
    kLimited: cal.k <= K_BOUNDS.min || cal.k >= K_BOUNDS.max,
  };
}
