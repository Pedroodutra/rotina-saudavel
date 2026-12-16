import type { IsoUtc, LocalDate, TimeZoneId, ValidationResult, Weekday } from './types';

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

export function validateFocusPlan(_plan: FocusPlan): ValidationResult {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Mudou nome/duração/dias/meta ⇒ nova revisão; sessões antigas guardam os snapshots. */
export function reviseFocusPlan(_plan: FocusPlan, _changes: Partial<Omit<FocusPlan, 'id' | 'revision'>>, _nowUtc: IsoUtc): FocusPlan {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

export function startFocusSession(_plan: FocusPlan, _id: string, _nowUtc: IsoUtc, _timeZoneId: TimeZoneId): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

export function pauseFocusSession(_session: FocusSession, _nowUtc: IsoUtc): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

export function resumeFocusSession(_session: FocusSession, _nowUtc: IsoUtc): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** `(fim − início) − Σ pausas`, em segundos inteiros; pausa aberta conta até `untilUtc`. */
export function validSeconds(_session: FocusSession, _untilUtc: IsoUtc): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Horário-alvo: início + duração-alvo + pausas já encerradas. */
export function targetEndsAt(_session: FocusSession): IsoUtc {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Ativa e já passou do horário-alvo: a UI deve perguntar (nunca encerrar sozinha). */
export function needsExpiredConfirmation(_session: FocusSession, _nowUtc: IsoUtc): boolean {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Encerramento normal (a pessoa tocou em "Encerrar"). */
export function completeFocusSession(_session: FocusSession, _nowUtc: IsoUtc): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Aplica a escolha da recuperação; `manual_end` precisa estar entre o início e agora. */
export function resolveExpiredSession(_session: FocusSession, _choice: ExpiredChoice, _nowUtc: IsoUtc): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

export function discardFocusSession(_session: FocusSession, _nowUtc: IsoUtc): FocusSession {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}

/** Total válido por plano na semana de `weekOf` (segunda a domingo), com a meta semanal. */
export function weeklyFocusSummary(
  _plans: readonly FocusPlan[],
  _sessions: readonly FocusSession[],
  _weekOf: LocalDate,
): FocusWeekSummary[] {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-102
}
