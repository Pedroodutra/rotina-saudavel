import type { IsoUtc, RecurrencePlan } from './types';

/**
 * Geração de arquivo iCalendar (RFC 5545) para o Calendário do sistema.
 * Única forma confiável de lembrete com o app fechado neste corte (H7).
 */
export interface IcsSource {
  plan: RecurrencePlan;
  /** Título real (ex.: nome do medicamento). Só usado se `showDetails` for true. */
  title: string;
}

export interface IcsOptions {
  /** false (padrão) ⇒ texto genérico "Você tem um lembrete programado". */
  showDetails: boolean;
  /** Minutos antes do horário para o VALARM (0 = no horário). */
  alarmMinutesBefore: number;
  /** DTSTAMP dos eventos. */
  generatedAtUtc: IsoUtc;
}

export const GENERIC_REMINDER_TEXT = 'Você tem um lembrete programado';

/**
 * Um VEVENT por (plano, horário), com:
 * - UID estável `<planId>-<HHMM>@rotina-saudavel` (reimportar substitui, não duplica);
 * - DTSTART com TZID do plano; RRULE simples: daily → FREQ=DAILY,
 *   weekly_days → FREQ=WEEKLY;BYDAY=…, interval_days → FREQ=DAILY;INTERVAL=N,
 *   daily_window → um evento diário por horário da janela, once → sem RRULE;
 * - UNTIL quando houver `endDate`; VALARM ACTION:DISPLAY;
 * - linhas CRLF, dobradas em 75 octetos, texto escapado.
 */
export function buildIcs(_sources: readonly IcsSource[], _options: IcsOptions): string {
  // SCAFFOLD: substituir em T-005
  throw new Error('não implementado');
}

/**
 * Impressão digital dos horários exportados, para avisar "exporte de novo"
 * quando a configuração mudar depois da última exportação.
 */
export function scheduleFingerprint(_plans: readonly RecurrencePlan[]): string {
  // SCAFFOLD: substituir em T-005
  throw new Error('não implementado');
}
