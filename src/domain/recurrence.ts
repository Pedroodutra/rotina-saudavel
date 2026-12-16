import type { LocalDate, LocalTime, Occurrence, RecurrencePlan, RecurrenceRule, TimeZoneId, ValidationResult } from './types';
// Usar em T-002: `waterWindowTimes` (./water) para daily_window e `localToUtc` (./time) para o instante UTC.

/**
 * Expande um plano de recorrência em ocorrências entre `from` e `to` (datas
 * locais inclusivas), no fuso do plano. Regras (plano v2.3, seção 9):
 * - respeita `anchorDate`/`endDate` e `enabled`;
 * - hora local inexistente (horário de verão) → primeiro minuto válido
 *   posterior, guardado em `resolvedLocalTime`;
 * - hora local repetida → primeira ocorrência;
 * - `daily_window` delega o cálculo dos horários a `waterWindowTimes`.
 * Usa date-fns-tz para converter hora local ↔ UTC.
 */
export function expandPlan(_plan: RecurrencePlan, _from: LocalDate, _to: LocalDate): Occurrence[] {
  // SCAFFOLD: substituir em T-002
  throw new Error('não implementado');
}

/** Chave estável da ocorrência: plano + data local + horário nominal + fuso. */
export function occurrenceKey(_planId: string, _date: LocalDate, _time: LocalTime, _timeZoneId: TimeZoneId): string {
  // SCAFFOLD: substituir em T-002
  throw new Error('não implementado');
}

/** Valida a regra (formatos de hora, dias sem repetição 0–6, intervalo ≥ 1, etc.). */
export function validateRule(_rule: RecurrenceRule): ValidationResult {
  // SCAFFOLD: substituir em T-002
  throw new Error('não implementado');
}
