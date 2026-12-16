import { formatInTimeZone } from 'date-fns-tz';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from './types';

/**
 * Conversões de tempo. Fatos são guardados em UTC + fuso IANA; recorrências
 * em hora local de parede (`device_local`).
 */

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
  _date: LocalDate,
  _time: LocalTime,
  _timeZoneId: TimeZoneId,
): { utc: IsoUtc; resolvedLocalTime: LocalTime } {
  // SCAFFOLD: substituir em T-002
  throw new Error('não implementado');
}
