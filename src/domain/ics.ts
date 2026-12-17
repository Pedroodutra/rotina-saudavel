import { isLocalTime } from './local-time';
import { validateRule } from './recurrence';
import { assertTimeZone, dayNumberToLocalDate, localDateToDayNumber, localDateWeekday, localToUtc } from './time';
import type { IsoUtc, LocalDate, LocalTime, RecurrencePlan, RecurrenceRule } from './types';
import { waterWindowTimes } from './water';

/**
 * Geração de arquivo iCalendar (RFC 5545) para o Calendário do sistema.
 * Única forma confiável de lembrete com o app fechado neste corte (H7).
 */
export interface IcsSource {
  plan: RecurrencePlan;
  /** Título real (ex.: nome do medicamento). Só usado se `showDetails` for true. */
  title: string;
  /**
   * Corte 3 (H22): vários VALARM no mesmo evento, em minutos antes (ex.: [15, 5, 0]).
   * Ausente = um único VALARM com `IcsOptions.alarmMinutesBefore` (comportamento antigo).
   * Valores repetidos geram um VALARM só; lista vazia = evento sem lembrete.
   */
  alarmsMinutesBefore?: readonly number[];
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

const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;
const UID_DOMAIN = 'rotina-saudavel';
const BYDAY: readonly string[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** IDs aceitos no UID; evita injeção de propriedades no `.ics`. */
const PLAN_ID_RE = /^[A-Za-z0-9_-]+$/;

/** Escapa TEXT (RFC 5545, 3.3.11): `\`, `;`, `,` e quebras de linha. */
function escapeText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * Dobra uma linha lógica em linhas físicas de até 75 octetos UTF-8 (RFC 5545, 3.1).
 * Quebra só entre pontos de código, nunca no meio de um caractere multibyte.
 */
function foldLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let currentOctets = 0;
  for (const ch of line) {
    const octets = utf8Length(ch);
    if (currentOctets + octets > MAX_LINE_OCTETS) {
      parts.push(current);
      current = ' ';
      currentOctets = 1;
    }
    current += ch;
    currentOctets += octets;
  }
  parts.push(current);
  return parts.join(CRLF);
}

function compactDate(date: LocalDate): string {
  return date.replace(/-/g, '');
}

function compactTime(time: LocalTime): string {
  return time.replace(':', '');
}

/** Instante ISO → `YYYYMMDDTHHMMSSZ`. */
function utcStamp(iso: IsoUtc): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Instante UTC inválido: "${iso}"`);
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

function ruleTimes(rule: RecurrenceRule): LocalTime[] {
  const raw =
    rule.type === 'once'
      ? [rule.time]
      : rule.type === 'daily_window'
        ? waterWindowTimes({ start: rule.start, end: rule.end, intervalMinutes: rule.intervalMinutes })
        : rule.times;
  for (const t of raw) {
    if (!isLocalTime(t)) throw new Error(`Hora local inválida: "${t}"`);
  }
  // Horários repetidos gerariam UIDs repetidos.
  return [...new Set(raw)];
}

/**
 * Data do primeiro evento. Em `weekly_days` avança até o primeiro dia da
 * semana permitido, porque o DTSTART conta como ocorrência mesmo fora do BYDAY.
 */
function firstDate(plan: RecurrencePlan): LocalDate {
  const { rule } = plan;
  if (rule.type === 'once') return rule.date;
  if (rule.type === 'weekly_days' && rule.days.length > 0) {
    const days: readonly number[] = rule.days;
    let day = localDateToDayNumber(plan.anchorDate);
    // `validateRule` garante dias 0–6, então o laço para em no máximo 7 passos.
    while (!days.includes(localDateWeekday(dayNumberToLocalDate(day)))) day++;
    return dayNumberToLocalDate(day);
  }
  return plan.anchorDate;
}

/**
 * RRULE sem o prefixo. UNTIL fica em UTC (exigido com DTSTART;TZID) e aponta
 * para o horário do evento no último dia, que assim continua incluído.
 */
function rrule(plan: RecurrencePlan, time: LocalTime): string | undefined {
  const { rule } = plan;
  let base: string;
  switch (rule.type) {
    case 'once':
      return undefined;
    case 'daily':
    case 'daily_window':
      base = 'FREQ=DAILY';
      break;
    case 'weekly_days':
      base = `FREQ=WEEKLY;BYDAY=${[...new Set(rule.days)].sort((a, b) => a - b).map((d) => BYDAY[d]).join(',')}`;
      break;
    case 'interval_days':
      base = `FREQ=DAILY;INTERVAL=${rule.everyDays}`;
      break;
  }
  if (plan.endDate === undefined) return base;
  const until = localToUtc(plan.endDate, time, plan.timeZoneId).utc;
  return `${base};UNTIL=${utcStamp(until)}`;
}

function alarmTrigger(minutesBefore: number): string {
  const m = Math.max(0, Math.round(minutesBefore));
  return m === 0 ? 'PT0M' : `-PT${m}M`;
}

/** Gatilhos do evento, na ordem dada e sem repetição. */
function alarmTriggers(source: IcsSource, options: IcsOptions): string[] {
  return [...new Set((source.alarmsMinutesBefore ?? [options.alarmMinutesBefore]).map(alarmTrigger))];
}

/** VALARM silencioso (ACTION:DISPLAY, sem som). */
function alarmLines(trigger: string, text: string): string[] {
  return ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:${trigger}`, `DESCRIPTION:${text}`, 'END:VALARM'];
}

function eventLines(
  source: IcsSource,
  start: LocalDate,
  time: LocalTime,
  options: IcsOptions,
  dtstamp: string,
): string[] {
  const { plan } = source;
  const text = escapeText(options.showDetails ? source.title : GENERIC_REMINDER_TEXT);
  const rule = rrule(plan, time);
  return [
    'BEGIN:VEVENT',
    `UID:${plan.id}-${compactTime(time)}@${UID_DOMAIN}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART;TZID=${plan.timeZoneId}:${compactDate(start)}T${compactTime(time)}00`,
    ...(rule === undefined ? [] : [`RRULE:${rule}`]),
    `SUMMARY:${text}`,
    ...alarmTriggers(source, options).flatMap((trigger) => alarmLines(trigger, text)),
    'END:VEVENT',
  ];
}

/** Plano ligado, com regra válida, fuso IANA conhecido e ID seguro para o UID. */
function isExportable(plan: RecurrencePlan): boolean {
  if (!plan.enabled || !PLAN_ID_RE.test(plan.id)) return false;
  if (!validateRule(plan.rule).ok) return false;
  try {
    assertTimeZone(plan.timeZoneId);
    localDateToDayNumber(plan.anchorDate);
    if (plan.endDate !== undefined) localDateToDayNumber(plan.endDate);
  } catch {
    return false;
  }
  return true;
}

/**
 * Um VEVENT por (plano, horário), com:
 * - UID estável `<planId>-<HHMM>@rotina-saudavel` (reimportar substitui, não duplica);
 * - DTSTART com TZID do plano; RRULE simples: daily → FREQ=DAILY,
 *   weekly_days → FREQ=WEEKLY;BYDAY=…, interval_days → FREQ=DAILY;INTERVAL=N,
 *   daily_window → um evento diário por horário da janela, once → sem RRULE;
 * - UNTIL quando houver `endDate`; VALARM ACTION:DISPLAY (um por valor de
 *   `alarmsMinutesBefore`, ou um só com `alarmMinutesBefore`);
 * - linhas CRLF, dobradas em 75 octetos, texto escapado.
 *
 * Planos desligados ou inválidos (regra, fuso, datas ou ID fora de `[A-Za-z0-9_-]`)
 * são ignorados. Não há VTIMEZONE: o TZID é o ID IANA,
 * aceito pelos Calendários do iPhone e do Google.
 */
export function buildIcs(sources: readonly IcsSource[], options: IcsOptions): string {
  const dtstamp = utcStamp(options.generatedAtUtc);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//Rotina Saudavel//PWA//PT-BR`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const source of sources) {
    const { plan } = source;
    if (!isExportable(plan)) continue;
    const start = firstDate(plan);
    // Primeira ocorrência depois do fim: o plano não tem eventos.
    if (plan.endDate !== undefined && localDateToDayNumber(start) > localDateToDayNumber(plan.endDate)) continue;
    for (const time of ruleTimes(plan.rule)) {
      lines.push(...eventLines(source, start, time, options, dtstamp));
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/** FNV-1a de 32 bits, em hexadecimal. */
function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Impressão digital dos horários exportados, para avisar "exporte de novo"
 * quando a configuração mudar depois da última exportação.
 * Independe da ordem dos planos; considera tudo o que muda o `.ics`.
 */
export function scheduleFingerprint(plans: readonly RecurrencePlan[]): string {
  const canonical = JSON.stringify(
    [...plans]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((p) => [p.id, p.enabled, p.timeZoneId, p.anchorDate, p.endDate ?? null, p.rule]),
  );
  return `${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x050c5d1f)}`;
}
