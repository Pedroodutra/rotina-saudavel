import type { LocalTime } from './types';

/**
 * Utilitários de formato `HH:MM` (não são regra de negócio).
 * Implementados já no andaime para que água e recorrência possam ser
 * desenvolvidas em paralelo sem depender uma da outra.
 */

const LOCAL_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isLocalTime(value: string): value is LocalTime {
  return LOCAL_TIME_RE.test(value);
}

/** `"08:30"` → `510` (minutos desde a meia-noite). Lança erro se o formato for inválido. */
export function toMinutes(time: LocalTime): number {
  const match = LOCAL_TIME_RE.exec(time);
  if (!match) throw new Error(`Hora local inválida: "${time}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** `510` → `"08:30"`. Aceita 0…1439. */
export function fromMinutes(minutes: number): LocalTime {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439) {
    throw new Error(`Minutos fora do dia: ${minutes}`);
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
