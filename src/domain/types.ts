/**
 * Tipos compartilhados do domínio.
 *
 * O domínio é TypeScript puro: não importa Preact, Dexie nem nada de src/data
 * ou src/ui (regra verificada pelo ESLint). Isso permite testar todas as regras
 * com Vitest em Node, sem navegador e sem banco.
 */

/** Data local no formato `YYYY-MM-DD`. */
export type LocalDate = string;
/** Hora local de parede no formato `HH:MM` (24 h). */
export type LocalTime = string;
/** Instante absoluto ISO-8601 em UTC, ex.: `2026-12-16T11:00:00.000Z`. */
export type IsoUtc = string;
/** Identificador de fuso IANA, ex.: `America/Sao_Paulo`. */
export type TimeZoneId = string;
/** 0 = domingo … 6 = sábado (mesma convenção de `Date#getDay`). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Módulos com recorrência (lembretes). O corte 3 acrescenta `meal`: horários de
 * refeição (H22) moram em `recurrencePlans`, como água e remédios.
 */
export type ModuleType = 'water' | 'medication' | 'training' | 'meal';

/**
 * Módulos que podem ser excluídos isoladamente em Ajustes (H9 + H14).
 * `meal` não é um módulo à parte: os horários de refeição saem junto com `nutrition`.
 */
export type DataModule = Exclude<ModuleType, 'meal'> | 'nutrition' | 'focus' | 'cycle' | 'energy';

/** Resultado de validação sem exceção: a UI mostra `errors` ao lado do campo. */
export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

/**
 * Regra de recorrência suportada (seção 9.1 do plano v2.3).
 * Não aceitamos RRULE arbitrária: só estes formatos.
 * `times` permite vários horários por dia no mesmo plano (ex.: 08:00 e 20:00).
 */
export type RecurrenceRule =
  | { type: 'once'; date: LocalDate; time: LocalTime }
  | { type: 'daily'; times: LocalTime[] }
  | { type: 'weekly_days'; days: Weekday[]; times: LocalTime[] }
  | { type: 'interval_days'; everyDays: number; times: LocalTime[] }
  | { type: 'daily_window'; start: LocalTime; end: LocalTime; intervalMinutes: number };

/**
 * Plano de recorrência: fonte única da verdade para "quando" algo acontece.
 * Neste corte só existe `timezone_mode = device_local`: a hora de parede é
 * mantida e o fuso acompanha o aparelho.
 */
export interface RecurrencePlan {
  id: string;
  moduleType: ModuleType;
  rule: RecurrenceRule;
  /** Primeiro dia válido; também é a âncora de `interval_days`. */
  anchorDate: LocalDate;
  /** Último dia válido (inclusivo), opcional. */
  endDate?: LocalDate;
  timeZoneId: TimeZoneId;
  enabled: boolean;
}

/**
 * Ocorrência planejada: um compromisso previsto, calculado a partir do plano.
 * Não é um fato. Fatos (copo bebido, dose informada, treino concluído) são
 * registros separados que apontam para `occurrenceKey`.
 */
export interface Occurrence {
  planId: string;
  moduleType: ModuleType;
  /** Chave estável: mesma entrada ⇒ mesma chave (idempotência dos registros). */
  occurrenceKey: string;
  localDate: LocalDate;
  /** Horário nominal configurado. */
  localTime: LocalTime;
  /** Horário efetivo após ajuste de horário de verão (igual a `localTime` na maioria dos dias). */
  resolvedLocalTime: LocalTime;
  scheduledAtUtc: IsoUtc;
  timeZoneId: TimeZoneId;
}
