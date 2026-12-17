import type { WeightCondition, WeightLog } from './energy';
import type { SetLog } from './training/types';
import { dayNumberToLocalDate, isLocalDate, localDateToDayNumber, utcToLocalDate } from './time';
import type { LocalDate } from './types';
import { weekStart } from './week';

/**
 * Evolução (H25): só descreve, nunca julga. Sem "bom/ruim", sem metas, sem
 * previsões. Toda estimativa leva fórmula, margem e versão.
 */

export const E1RM_FORMULA_VERSION = 'e1rm-epley@1';
export const E1RM_FORMULA_LABEL = 'Epley: carga × (1 + repetições ÷ 30)';
/** Margem exibida da força estimada (fração). Epley perde precisão acima de ~10 reps. */
export const E1RM_MARGIN = 0.1;
export const MOVING_AVERAGE_DAYS = 7;

/** Palavras proibidas nos textos (teste de "sem adjetivo de avaliação"). */
export const JUDGMENT_WORDS: readonly string[] = ['bom', 'boa', 'ruim', 'ótimo', 'ótima', 'excelente', 'parabéns', 'piorou', 'melhorou', 'fraco', 'forte', 'meta'];

export const EVOLUTION_NOTE =
  'Peso subindo junto com a força pode ser ganho de músculo. A balança é só um ponto de avaliação.';

export type EvolutionPart = 'strength' | 'weight' | 'consistency';

export interface StrengthMark {
  date: LocalDate;
  loadGrams: number;
  reps: number;
  e1rmGrams: number;
  e1rmMinGrams: number;
  e1rmMaxGrams: number;
  formulaVersion: string;
}

export interface WeightPoint {
  date: LocalDate;
  weightGrams: number;
  /** Média móvel de 7 dias dentro da mesma condição. */
  movingAverageGrams: number;
}

export interface ConsistencyWeek {
  weekStart: LocalDate;
  workoutsDone: number;
  averageWaterMl: number;
}

export function estimateE1rm(loadGrams: number, reps: number): Pick<StrengthMark, 'e1rmGrams' | 'e1rmMinGrams' | 'e1rmMaxGrams' | 'formulaVersion'> {
  if (!Number.isFinite(loadGrams) || loadGrams <= 0) {
    throw new Error('Carga inválida: informe gramas maiores que zero.');
  }
  if (!Number.isInteger(reps) || reps < 1) {
    throw new Error('Repetições inválidas: informe um número inteiro maior ou igual a 1.');
  }
  const e1rm = loadGrams * (1 + reps / 30);
  return {
    e1rmGrams: Math.round(e1rm),
    e1rmMinGrams: Math.round(e1rm * (1 - E1RM_MARGIN)),
    e1rmMaxGrams: Math.round(e1rm * (1 + E1RM_MARGIN)),
    formulaVersion: E1RM_FORMULA_VERSION,
  };
}

/** Série de trabalho com carga e repetições válidas para a estimativa. */
export function isStrengthSet(set: SetLog): set is SetLog & { loadGrams: number; reps: number } {
  return (
    !set.isWarmup &&
    set.loadGrams !== undefined &&
    Number.isFinite(set.loadGrams) &&
    set.loadGrams > 0 &&
    set.reps !== undefined &&
    Number.isInteger(set.reps) &&
    set.reps >= 1
  );
}

/** Melhor série de trabalho por dia (maior e1RM) de um exercício, em ordem de data. */
export function strengthMarks(sets: readonly SetLog[], exerciseId: string, timeZoneId: string): StrengthMark[] {
  const bestByDate = new Map<LocalDate, StrengthMark>();
  for (const set of sets) {
    if (set.exerciseId !== exerciseId || !isStrengthSet(set)) continue;
    const date = utcToLocalDate(set.loggedAtUtc, timeZoneId);
    const mark: StrengthMark = { date, loadGrams: set.loadGrams, reps: set.reps, ...estimateE1rm(set.loadGrams, set.reps) };
    const current = bestByDate.get(date);
    if (current === undefined || mark.e1rmGrams > current.e1rmGrams) bestByDate.set(date, mark);
  }
  return [...bestByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const KG_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2, useGrouping: false });

function formatKg(grams: number): string {
  return KG_FMT.format(grams / 1000);
}

function weeksLabel(fromDate: LocalDate, toDate: LocalDate): string {
  const weeks = Math.floor((localDateToDayNumber(toDate) - localDateToDayNumber(fromDate)) / 7);
  if (weeks < 1) return 'menos de 1 semana';
  return weeks === 1 ? '1 semana' : `${weeks} semanas`;
}

/** "sua carga no supino subiu de 40 para 50 kg em 8 semanas" (subiu / ficou igual / desceu). */
export function describeStrengthChange(exerciseName: string, marks: readonly StrengthMark[]): string | undefined {
  const first = marks[0];
  const last = marks[marks.length - 1];
  if (marks.length < 2 || first === undefined || last === undefined) return undefined;
  const period = weeksLabel(first.date, last.date);
  const subject = `sua carga no ${exerciseName}`;
  if (last.loadGrams === first.loadGrams) {
    return `${subject} ficou igual em ${formatKg(first.loadGrams)} kg ao longo de ${period}`;
  }
  const verb = last.loadGrams > first.loadGrams ? 'subiu' : 'desceu';
  return `${subject} ${verb} de ${formatKg(first.loadGrams)} para ${formatKg(last.loadGrams)} kg em ${period}`;
}

/** Séries separadas por condição (ausente = 'unknown'), cada uma com média móvel de 7 dias. */
export function weightSeries(logs: readonly WeightLog[]): Partial<Record<WeightCondition | 'unknown', WeightPoint[]>> {
  const byCondition = new Map<WeightCondition | 'unknown', WeightLog[]>();
  for (const log of logs) {
    const key = log.condition ?? 'unknown';
    const group = byCondition.get(key) ?? [];
    group.push(log);
    byCondition.set(key, group);
  }
  const result: Partial<Record<WeightCondition | 'unknown', WeightPoint[]>> = {};
  for (const [key, group] of byCondition) {
    const sorted = [...group].sort(
      (a, b) => a.localDate.localeCompare(b.localDate) || a.recordedAtUtc.localeCompare(b.recordedAtUtc),
    );
    result[key] = sorted.map((log, i) => {
      const day = localDateToDayNumber(log.localDate);
      const window = sorted.slice(0, i + 1).filter((other) => day - localDateToDayNumber(other.localDate) < MOVING_AVERAGE_DAYS);
      const sum = window.reduce((acc, other) => acc + other.weightGrams, 0);
      return { date: log.localDate, weightGrams: log.weightGrams, movingAverageGrams: Math.round(sum / window.length) };
    });
  }
  return result;
}

export function consistencyWeeks(input: {
  completedWorkoutDates: readonly LocalDate[];
  waterTotalsByDate: Readonly<Record<LocalDate, number>>;
  from: LocalDate;
  to: LocalDate;
}): ConsistencyWeek[] {
  const { from, to } = input;
  if (!isLocalDate(from) || !isLocalDate(to)) throw new Error('Datas inválidas (use AAAA-MM-DD).');
  if (from > to) throw new Error('Intervalo inválido: o início vem depois do fim.');
  const inRange = (date: LocalDate): boolean => date >= from && date <= to;

  const weeks: ConsistencyWeek[] = [];
  const lastStart = localDateToDayNumber(weekStart(to));
  for (let start = localDateToDayNumber(weekStart(from)); start <= lastStart; start += 7) {
    const days = Array.from({ length: 7 }, (_, i) => dayNumberToLocalDate(start + i)).filter(inRange);
    const daySet = new Set(days);
    const workoutsDone = input.completedWorkoutDates.filter((d) => daySet.has(d)).length;
    const waterDays = days.filter((d) => Object.prototype.hasOwnProperty.call(input.waterTotalsByDate, d));
    const waterSum = waterDays.reduce((acc, d) => acc + (input.waterTotalsByDate[d] ?? 0), 0);
    weeks.push({
      weekStart: dayNumberToLocalDate(start),
      workoutsDone,
      averageWaterMl: waterDays.length === 0 ? 0 : Math.round(waterSum / waterDays.length),
    });
  }
  return weeks;
}
