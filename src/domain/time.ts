import { formatInTimeZone } from 'date-fns-tz';
import { isLocalTime, toMinutes } from './local-time';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from './types';

/**
 * Conversões de tempo. Fatos são guardados em UTC + fuso IANA; recorrências
 * em hora local de parede (`device_local`).
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Deslocamento do fuso (hora de parede − UTC, em ms) num instante.
 * Lê a hora de parede via Intl (`formatInTimeZone`); o `getTimezoneOffset` do
 * date-fns-tz erra perto das transições de horário de verão.
 */
function offsetMs(instant: number, timeZoneId: TimeZoneId): number {
  const wall = formatInTimeZone(new Date(instant), timeZoneId, 'yyyy-MM-dd HH:mm:ss');
  const [y, mo, d, h, mi, se] = wall.split(/[- :]/).map(Number) as [number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, se) - Math.floor(instant / 1000) * 1000;
}

/** Lança erro se `timeZoneId` não for um fuso IANA reconhecido. */
export function assertTimeZone(timeZoneId: TimeZoneId): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZoneId });
  } catch {
    throw new Error(`Fuso IANA desconhecido: "${timeZoneId}".`);
  }
}

/** Data local (YYYY-MM-DD) de um instante UTC no fuso dado. Base dos totais diários. */
export function utcToLocalDate(utc: IsoUtc, timeZoneId: TimeZoneId): LocalDate {
  return formatInTimeZone(new Date(utc), timeZoneId, 'yyyy-MM-dd');
}

/** Fuso IANA atual do aparelho. */
export function deviceTimeZone(): TimeZoneId {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Converte data + hora local de parede num instante UTC no fuso dado.
 * Política de horário de verão (plano v2.3, 9.3):
 * - hora inexistente → primeiro minuto válido posterior (`resolvedLocalTime`);
 * - hora repetida → primeira ocorrência (fold 0).
 */
export function localToUtc(
  date: LocalDate,
  time: LocalTime,
  timeZoneId: TimeZoneId,
): { utc: IsoUtc; resolvedLocalTime: LocalTime } {
  if (!isLocalTime(time)) throw new Error(`Hora local inválida: "${time}" (use HH:MM).`);
  const [year, month, day] = parseLocalDate(date);
  assertTimeZone(timeZoneId);
  const offsetAt = (instant: number): number => offsetMs(instant, timeZoneId);
  // Hora de parede lida como se fosse UTC; o instante real é `wall − deslocamento`.
  const wall = Date.UTC(year, month - 1, day) + toMinutes(time) * MINUTE_MS;
  // Deslocamentos antes e depois de uma eventual transição (nenhum fuso muda duas vezes em 2 dias).
  const before = offsetAt(wall - DAY_MS);
  const after = offsetAt(wall + DAY_MS);
  const candidates = [wall - before, wall - after]
    .filter((instant) => offsetAt(instant) === wall - instant)
    .sort((a, b) => a - b);

  // Hora repetida: há dois candidatos válidos; fica o primeiro (fold 0).
  const first = candidates[0];
  if (first !== undefined) return { utc: new Date(first).toISOString(), resolvedLocalTime: time };

  // Hora inexistente: o primeiro minuto válido posterior é o instante da transição.
  let lo = wall - after; // ainda no deslocamento antigo
  let hi = wall - before; // já no deslocamento novo
  while (hi - lo > MINUTE_MS) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE_MS) * MINUTE_MS;
    if (offsetAt(mid) === before) lo = mid;
    else hi = mid;
  }
  return { utc: new Date(hi).toISOString(), resolvedLocalTime: formatInTimeZone(new Date(hi), timeZoneId, 'HH:mm') };
}

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `true` se `value` é uma data de calendário real no formato `YYYY-MM-DD`. */
export function isLocalDate(value: string): value is LocalDate {
  const match = LOCAL_DATE_RE.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

/** `"2026-12-16"` → `[2026, 12, 16]`. Lança erro se não for data válida. */
function parseLocalDate(date: LocalDate): [number, number, number] {
  if (!isLocalDate(date)) throw new Error(`Data local inválida: "${date}" (use AAAA-MM-DD).`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

/** Dias de calendário desde 1970-01-01 (independe de fuso e de horário de verão). */
export function localDateToDayNumber(date: LocalDate): number {
  const [y, m, d] = parseLocalDate(date);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

/** Inversa de `localDateToDayNumber`. */
export function dayNumberToLocalDate(dayNumber: number): LocalDate {
  return new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
}

/** Dia da semana de uma data de calendário: 0 = domingo … 6 = sábado. */
export function localDateWeekday(date: LocalDate): number {
  return new Date(localDateToDayNumber(date) * DAY_MS).getUTCDay();
}
