import { assertTimeZone, utcToLocalDate } from './time';
import type { IsoUtc, LocalDate, TimeZoneId, ValidationResult, Weekday } from './types';
import { weekStart } from './week';

/**
 * Foco (H11, seção 4.6 do plano). Toda duração é calculada a partir de instantes
 * UTC, então mudar de fuso não altera nada. Pausas são intervalos gravados.
 */

export interface FocusPlan {
  id: string;
  name: string;
  targetDurationSeconds: number;
  weekdays: Weekday[];
  /** Meta semanal em segundos (opcional). */
  weeklyTargetSeconds?: number;
  revision: number;
  createdAtUtc: IsoUtc;
  updatedAtUtc: IsoUtc;
  /** Arquivar esconde o plano mas preserva o histórico. */
  archivedAt?: IsoUtc;
}

export type FocusStatus = 'active' | 'paused' | 'completed' | 'discarded';
/** Como a sessão terminou (registrado para sempre). */
export type EndConfirmationSource = 'normal' | 'expired_target' | 'expired_manual' | 'discarded';

export interface FocusPause {
  startedAtUtc: IsoUtc;
  /** Ausente = pausa em andamento (no máximo uma por sessão). */
  endedAtUtc?: IsoUtc;
}

export interface FocusSession {
  id: string;
  planId: string;
  activityNameSnapshot: string;
  targetDurationSecondsSnapshot: number;
  planRevisionSnapshot: number;
  startedAtUtc: IsoUtc;
  status: FocusStatus;
  /** Pausas embutidas na sessão (ver D8 do plano do corte 2). */
  pauses: FocusPause[];
  endedAtUtc?: IsoUtc;
  endConfirmationSource?: EndConfirmationSource;
  /** Tempo válido confirmado, gravado ao concluir. */
  validSeconds?: number;
  /** Dia local do início (agrupamentos diário/semanal e teto de XP). */
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
}

/** Escolha da pessoa ao reabrir uma sessão ativa depois do horário-alvo. */
export type ExpiredChoice =
  | { kind: 'until_target' }
  | { kind: 'manual_end'; endedAtUtc: IsoUtc }
  | { kind: 'discard' };

export interface FocusWeekSummary {
  planId: string;
  validSeconds: number;
  weeklyTargetSeconds?: number;
}

export function validateFocusPlan(plan: FocusPlan): ValidationResult {
  const errors: string[] = [];
  if (plan.name.trim() === '') errors.push('Informe o nome da atividade.');
  if (!Number.isInteger(plan.targetDurationSeconds) || plan.targetDurationSeconds <= 0) {
    errors.push('A duração-alvo deve ser um número inteiro de segundos maior que zero.');
  }
  if (plan.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    errors.push('Dias da semana inválidos (use 0 = domingo … 6 = sábado).');
  }
  if (
    plan.weeklyTargetSeconds !== undefined &&
    (!Number.isInteger(plan.weeklyTargetSeconds) || plan.weeklyTargetSeconds < 0)
  ) {
    errors.push('A meta semanal não pode ser negativa.');
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Mudou nome/duração/dias/meta ⇒ nova revisão; sessões antigas guardam os snapshots. */
export function reviseFocusPlan(plan: FocusPlan, changes: Partial<Omit<FocusPlan, 'id' | 'revision'>>, nowUtc: IsoUtc): FocusPlan {
  return { ...plan, ...changes, id: plan.id, revision: plan.revision + 1, updatedAtUtc: nowUtc };
}

export function startFocusSession(plan: FocusPlan, id: string, nowUtc: IsoUtc, timeZoneId: TimeZoneId): FocusSession {
  assertTimeZone(timeZoneId);
  return {
    id,
    planId: plan.id,
    activityNameSnapshot: plan.name,
    targetDurationSecondsSnapshot: plan.targetDurationSeconds,
    planRevisionSnapshot: plan.revision,
    startedAtUtc: nowUtc,
    status: 'active',
    pauses: [],
    localDate: utcToLocalDate(nowUtc, timeZoneId),
    timeZoneId,
  };
}

const ms = (utc: IsoUtc): number => Date.parse(utc);

function isOpen(session: FocusSession): boolean {
  return session.status === 'active' || session.status === 'paused';
}

function assertOpen(session: FocusSession, action: string): void {
  if (!isOpen(session)) throw new Error(`Não é possível ${action} uma sessão ${session.status === 'completed' ? 'concluída' : 'descartada'}.`);
}

/** Último instante já registrado na sessão (início ou bordas das pausas). */
function lastRecordedMs(session: FocusSession): number {
  return session.pauses.reduce(
    (max, p) => Math.max(max, ms(p.startedAtUtc), p.endedAtUtc === undefined ? -Infinity : ms(p.endedAtUtc)),
    ms(session.startedAtUtc),
  );
}

/** Fecha a pausa aberta (se houver) em `atUtc`. */
function closeOpenPause(pauses: readonly FocusPause[], atUtc: IsoUtc): FocusPause[] {
  return pauses.map((p) => (p.endedAtUtc === undefined ? { ...p, endedAtUtc: atUtc } : p));
}

export function pauseFocusSession(session: FocusSession, nowUtc: IsoUtc): FocusSession {
  assertOpen(session, 'pausar');
  if (session.status === 'paused') throw new Error('A sessão já está pausada.');
  if (ms(nowUtc) < lastRecordedMs(session)) throw new Error('A pausa não pode começar antes do início da sessão ou do fim da pausa anterior.');
  return { ...session, status: 'paused', pauses: [...session.pauses, { startedAtUtc: nowUtc }] };
}

export function resumeFocusSession(session: FocusSession, nowUtc: IsoUtc): FocusSession {
  assertOpen(session, 'retomar');
  if (session.status !== 'paused') throw new Error('A sessão não está pausada.');
  if (ms(nowUtc) < lastRecordedMs(session)) throw new Error('Não é possível retomar antes do início da pausa.');
  return { ...session, status: 'active', pauses: closeOpenPause(session.pauses, nowUtc) };
}

/** `(fim − início) − Σ pausas`, em segundos inteiros; pausa aberta conta até `untilUtc`. */
export function validSeconds(session: FocusSession, untilUtc: IsoUtc): number {
  const start = ms(session.startedAtUtc);
  const end = ms(session.endedAtUtc ?? untilUtc);
  const paused = session.pauses.reduce((sum, p) => {
    const from = Math.max(start, ms(p.startedAtUtc));
    const to = Math.min(end, ms(p.endedAtUtc ?? untilUtc));
    return sum + Math.max(0, to - from);
  }, 0);
  return Math.max(0, Math.floor((end - start - paused) / 1000));
}

/** Horário-alvo: início + duração-alvo + pausas já encerradas. */
export function targetEndsAt(session: FocusSession): IsoUtc {
  const closedPauses = session.pauses.reduce(
    (sum, p) => (p.endedAtUtc === undefined ? sum : sum + ms(p.endedAtUtc) - ms(p.startedAtUtc)),
    0,
  );
  return new Date(ms(session.startedAtUtc) + session.targetDurationSecondsSnapshot * 1000 + closedPauses).toISOString();
}

/** Ativa e já passou do horário-alvo: a UI deve perguntar (nunca encerrar sozinha). */
export function needsExpiredConfirmation(session: FocusSession, nowUtc: IsoUtc): boolean {
  return session.status === 'active' && ms(nowUtc) > ms(targetEndsAt(session));
}

/** Conclui em `endUtc` com a origem dada; fecha a pausa aberta e grava o tempo válido. */
function finish(session: FocusSession, endUtc: IsoUtc, source: Exclude<EndConfirmationSource, 'discarded'>): FocusSession {
  assertOpen(session, 'encerrar');
  if (ms(endUtc) < ms(session.startedAtUtc)) throw new Error('O fim não pode ser antes do início da sessão.');
  const closed: FocusSession = {
    ...session,
    status: 'completed',
    pauses: closeOpenPause(session.pauses, endUtc),
    endedAtUtc: endUtc,
    endConfirmationSource: source,
  };
  return { ...closed, validSeconds: validSeconds(closed, endUtc) };
}

/** Encerramento normal (a pessoa tocou em "Encerrar"). */
export function completeFocusSession(session: FocusSession, nowUtc: IsoUtc): FocusSession {
  return finish(session, nowUtc, 'normal');
}

/** Aplica a escolha da recuperação; `manual_end` precisa estar entre o início e agora. */
export function resolveExpiredSession(session: FocusSession, choice: ExpiredChoice, nowUtc: IsoUtc): FocusSession {
  switch (choice.kind) {
    case 'until_target':
      return finish(session, targetEndsAt(session), 'expired_target');
    case 'manual_end':
      if (ms(choice.endedAtUtc) > ms(nowUtc)) throw new Error('O fim ajustado não pode ser depois de agora.');
      return finish(session, choice.endedAtUtc, 'expired_manual');
    case 'discard':
      return discardFocusSession(session, nowUtc);
  }
}

export function discardFocusSession(session: FocusSession, nowUtc: IsoUtc): FocusSession {
  assertOpen(session, 'descartar');
  return {
    ...session,
    status: 'discarded',
    pauses: closeOpenPause(session.pauses, nowUtc),
    endedAtUtc: nowUtc,
    endConfirmationSource: 'discarded',
  };
}

/** Total válido por plano na semana de `weekOf` (segunda a domingo), com a meta semanal. */
export function weeklyFocusSummary(
  plans: readonly FocusPlan[],
  sessions: readonly FocusSession[],
  weekOf: LocalDate,
): FocusWeekSummary[] {
  const week = weekStart(weekOf);
  const totals = new Map<string, number>();
  for (const s of sessions) {
    if (s.status !== 'completed' || weekStart(s.localDate) !== week) continue;
    totals.set(s.planId, (totals.get(s.planId) ?? 0) + (s.validSeconds ?? 0));
  }
  return plans.map((plan) => ({
    planId: plan.id,
    validSeconds: totals.get(plan.id) ?? 0,
    ...(plan.weeklyTargetSeconds === undefined ? {} : { weeklyTargetSeconds: plan.weeklyTargetSeconds }),
  }));
}
