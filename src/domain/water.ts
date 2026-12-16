import type { IsoUtc, LocalDate, LocalTime, TimeZoneId, ValidationResult } from './types';
// Usar em T-001: `utcToLocalDate` (./time) para decidir a que dia local um registro pertence.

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

export type WaterLogSource = 'manual' | 'quick_add' | 'reminder';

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
export function validateWaterWindow(_window: WaterWindow): ValidationResult {
  // SCAFFOLD: substituir em T-001
  throw new Error('não implementado');
}

/**
 * Horários do dia: `start + k × intervalo` enquanto `<= end`.
 * Quantidade = `floor((end − start) / intervalo) + 1`; o fim não é acrescentado
 * quando não coincide com um passo (08:00–22:10 / 60 min → 15 horários).
 */
export function waterWindowTimes(_window: WaterWindow): LocalTime[] {
  // SCAFFOLD: substituir em T-001
  throw new Error('não implementado');
}

/** Soma apenas registros feitos naquele dia local. Lembrete ignorado não entra. */
export function dailyWaterTotal(_logs: readonly WaterLog[], _date: LocalDate, _timeZoneId: TimeZoneId): number {
  // SCAFFOLD: substituir em T-001
  throw new Error('não implementado');
}

/** Valida quantidade (> 0, inteiro, em ml) de registro, sugestão, meta e botões rápidos. */
export function validateWaterSettings(_settings: WaterSettings): ValidationResult {
  // SCAFFOLD: substituir em T-001
  throw new Error('não implementado');
}
