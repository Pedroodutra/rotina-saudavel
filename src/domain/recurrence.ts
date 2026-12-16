import { isLocalTime, toMinutes } from './local-time';
import { dayNumberToLocalDate, isLocalDate, localDateToDayNumber, localDateWeekday, localToUtc } from './time';
import type { LocalDate, LocalTime, Occurrence, RecurrencePlan, RecurrenceRule, TimeZoneId, ValidationResult } from './types';
import { validateWaterWindow, waterWindowTimes } from './water';

/**
 * Expande um plano de recorrência em ocorrências entre `from` e `to` (datas
 * locais inclusivas), no fuso do plano. Regras (plano v2.3, seção 9):
 * - respeita `anchorDate`/`endDate` e `enabled`;
 * - hora local inexistente (horário de verão) → primeiro minuto válido
 *   posterior, guardado em `resolvedLocalTime`;
 * - hora local repetida → primeira ocorrência;
 * - `daily_window` delega o cálculo dos horários a `waterWindowTimes`.
 * A conversão hora local → UTC fica em `localToUtc`. Lança erro se a regra for inválida.
 */
export function expandPlan(plan: RecurrencePlan, from: LocalDate, to: LocalDate): Occurrence[] {
  const validation = validateRule(plan.rule);
  if (!validation.ok) throw new Error(`Regra de recorrência inválida: ${validation.errors.join(' ')}`);
  if (!plan.enabled) return [];

  const anchor = localDateToDayNumber(plan.anchorDate);
  const first = Math.max(localDateToDayNumber(from), anchor);
  let last = localDateToDayNumber(to);
  if (plan.endDate !== undefined) last = Math.min(last, localDateToDayNumber(plan.endDate));

  const times = sortedTimes(plan.rule);
  const occurrences: Occurrence[] = [];
  for (let day = first; day <= last; day++) {
    const date = dayNumberToLocalDate(day);
    if (!occursOn(plan.rule, date, day - anchor)) continue;
    for (const time of times) {
      const { utc, resolvedLocalTime } = localToUtc(date, time, plan.timeZoneId);
      occurrences.push({
        planId: plan.id,
        moduleType: plan.moduleType,
        occurrenceKey: occurrenceKey(plan.id, date, time, plan.timeZoneId),
        localDate: date,
        localTime: time,
        resolvedLocalTime,
        scheduledAtUtc: utc,
        timeZoneId: plan.timeZoneId,
      });
    }
  }
  return occurrences;
}

/** O plano tem ocorrência nesta data? `daysSinceAnchor` ≥ 0. */
function occursOn(rule: RecurrenceRule, date: LocalDate, daysSinceAnchor: number): boolean {
  switch (rule.type) {
    case 'once':
      return rule.date === date;
    case 'daily':
    case 'daily_window':
      return true;
    case 'weekly_days':
      return (rule.days as readonly number[]).includes(localDateWeekday(date));
    case 'interval_days':
      return daysSinceAnchor % rule.everyDays === 0;
  }
}

/** Horários nominais do dia em ordem cronológica. */
function sortedTimes(rule: RecurrenceRule): LocalTime[] {
  switch (rule.type) {
    case 'once':
      return [rule.time];
    case 'daily_window':
      return waterWindowTimes(rule);
    default:
      return [...rule.times].sort((a, b) => toMinutes(a) - toMinutes(b));
  }
}

/**
 * Chave estável da ocorrência: plano + data local + horário nominal + fuso.
 * Partes serializadas em JSON, para que nenhuma concatenação colida.
 */
export function occurrenceKey(planId: string, date: LocalDate, time: LocalTime, timeZoneId: TimeZoneId): string {
  return JSON.stringify([planId, date, time, timeZoneId]);
}

/** Valida a regra (formatos de hora, dias sem repetição 0–6, intervalo ≥ 1, etc.). */
export function validateRule(rule: RecurrenceRule): ValidationResult {
  const errors: string[] = [];
  switch (rule.type) {
    case 'once':
      if (!isLocalDate(rule.date)) errors.push('Data inválida (use AAAA-MM-DD).');
      if (!isLocalTime(rule.time)) errors.push('Hora inválida (use HH:MM).');
      break;
    case 'daily':
      validateTimes(rule.times, errors);
      break;
    case 'weekly_days': {
      const days: readonly number[] = rule.days;
      if (days.length === 0) errors.push('Escolha pelo menos um dia da semana.');
      if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        errors.push('Dia da semana inválido (0 = domingo … 6 = sábado).');
      }
      if (new Set(days).size !== days.length) errors.push('Dia da semana repetido.');
      validateTimes(rule.times, errors);
      break;
    }
    case 'interval_days':
      if (!Number.isInteger(rule.everyDays) || rule.everyDays < 1) {
        errors.push('O intervalo deve ser um número inteiro de dias, a partir de 1.');
      }
      validateTimes(rule.times, errors);
      break;
    case 'daily_window': {
      const window = validateWaterWindow(rule);
      if (!window.ok) errors.push(...window.errors);
      break;
    }
    default:
      errors.push('Tipo de recorrência não suportado.');
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function validateTimes(times: readonly string[], errors: string[]): void {
  if (times.length === 0) errors.push('Informe pelo menos um horário.');
  times.forEach((time, i) => {
    if (!isLocalTime(time)) errors.push(`Horário ${i + 1} inválido: "${time}" (use HH:MM).`);
  });
  if (new Set(times).size !== times.length) errors.push('Horário repetido.');
}
