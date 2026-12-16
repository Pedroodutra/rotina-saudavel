import { dayNumberToLocalDate, localDateToDayNumber, localDateWeekday } from './time';
import type { LocalDate } from './types';

/**
 * Semana local de segunda a domingo (convenção brasileira de calendário).
 * Utilitário compartilhado por Alimentação, Foco e XP (totais e metas semanais).
 * Implementado no andaime porque não é regra de negócio; os testes entram em T-101.
 */
export function weekStart(date: LocalDate): LocalDate {
  // localDateWeekday: 0 = domingo … 6 = sábado. Segunda = 1.
  const back = (localDateWeekday(date) + 6) % 7;
  return dayNumberToLocalDate(localDateToDayNumber(date) - back);
}

/** Os 7 dias da semana que contém `date`, de segunda a domingo. */
export function weekDates(date: LocalDate): LocalDate[] {
  const first = localDateToDayNumber(weekStart(date));
  return Array.from({ length: 7 }, (_, i) => dayNumberToLocalDate(first + i));
}

/** Os `count` dias que terminam em `date` (inclusive), do mais antigo ao mais novo. */
export function lastDays(date: LocalDate, count: number): LocalDate[] {
  const last = localDateToDayNumber(date);
  return Array.from({ length: count }, (_, i) => dayNumberToLocalDate(last - count + 1 + i));
}
