import { fromMinutes, isLocalTime, toMinutes } from './local-time';
import { utcToLocalDate } from './time';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId, ValidationResult } from './types';

/** Intervalo mínimo entre lembretes de água, em minutos. */
export const MIN_WATER_INTERVAL_MINUTES = 15;

/** Janela diária de lembretes de água. Início e fim são inclusivos. */
export interface WaterWindow {
  start: LocalTime;
  end: LocalTime;
  intervalMinutes: number;
}

/** Atributos próprios do módulo. A janela mora no RecurrencePlan (fonte única). */
export interface WaterSettings {
  recurrencePlanId: string;
  suggestedAmountMl: number;
  /** Meta pessoal opcional, nunca calculada pelo app. */
  dailyGoalMl?: number;
  /** Botões de registro rápido, ex.: [150, 250, 500]. */
  quickAmountsMl: number[];
}

/** `notification`: botão da notificação (H21), consolidado da fila do service worker. */
export type WaterLogSource = 'manual' | 'quick_add' | 'reminder' | 'notification';

/** Fato: um registro de consumo feito pela pessoa. */
export interface WaterLog {
  id: string;
  amountMl: number;
  occurredAtUtc: IsoUtc;
  timeZoneId: TimeZoneId;
  source: WaterLogSource;
  /** Presente só quando o registro veio de um lembrete. */
  occurrenceKey?: string;
}

/** Mínimo de 15 min, `start <= end` (não cruza a meia-noite), horas válidas. */
export function validateWaterWindow(window: WaterWindow): ValidationResult {
  const errors: string[] = [];
  const startOk = isLocalTime(window.start);
  const endOk = isLocalTime(window.end);
  if (!startOk) errors.push('Hora de início inválida (use HH:MM).');
  if (!endOk) errors.push('Hora de fim inválida (use HH:MM).');
  if (startOk && endOk && toMinutes(window.start) > toMinutes(window.end)) {
    errors.push('O início deve ser antes do fim; a janela não pode cruzar a meia-noite.');
  }
  if (!Number.isInteger(window.intervalMinutes) || window.intervalMinutes < MIN_WATER_INTERVAL_MINUTES) {
    errors.push(`O intervalo deve ser de pelo menos ${MIN_WATER_INTERVAL_MINUTES} minutos.`);
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * Horários do dia: `start + k × intervalo` enquanto `<= end`.
 * Quantidade = `floor((end − start) / intervalo) + 1`; o fim não é acrescentado
 * quando não coincide com um passo (08:00–22:10 / 60 min → 15 horários).
 * Espera uma janela válida (ver `validateWaterWindow`); lança erro caso contrário.
 */
export function waterWindowTimes(window: WaterWindow): LocalTime[] {
  const validation = validateWaterWindow(window);
  if (!validation.ok) throw new Error(`Janela de água inválida: ${validation.errors.join(' ')}`);
  const end = toMinutes(window.end);
  const times: LocalTime[] = [];
  for (let m = toMinutes(window.start); m <= end; m += window.intervalMinutes) {
    times.push(fromMinutes(m));
  }
  return times;
}

/** Soma apenas registros feitos naquele dia local. Lembrete ignorado não entra. */
export function dailyWaterTotal(logs: readonly WaterLog[], date: LocalDate, timeZoneId: TimeZoneId): number {
  return logs.reduce(
    (total, log) => (utcToLocalDate(log.occurredAtUtc, timeZoneId) === date ? total + log.amountMl : total),
    0,
  );
}

function isValidAmountMl(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/** Valida quantidade (> 0, inteiro, em ml) de registro, sugestão, meta e botões rápidos. */
export function validateWaterSettings(settings: WaterSettings): ValidationResult {
  const errors: string[] = [];
  if (!isValidAmountMl(settings.suggestedAmountMl)) {
    errors.push('A quantidade sugerida deve ser um número inteiro de ml maior que zero.');
  }
  if (settings.dailyGoalMl !== undefined && !isValidAmountMl(settings.dailyGoalMl)) {
    errors.push('A meta pessoal deve ser um número inteiro de ml maior que zero.');
  }
  settings.quickAmountsMl.forEach((amount, i) => {
    if (!isValidAmountMl(amount)) {
      errors.push(`O botão rápido ${i + 1} deve ser um número inteiro de ml maior que zero.`);
    }
  });
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
