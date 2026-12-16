import { formatInTimeZone } from 'date-fns-tz';
import { useEffect, useRef, useState } from 'preact/hooks';
import { targetEndsAt, type ExpiredChoice, type FocusSession } from '../../domain/focus';
import { deviceTimeZone, isLocalDate, localToUtc } from '../../domain/time';
import type { IsoUtc } from '../../domain/types';

interface FocusRecoveryProps {
  session: FocusSession;
  busy?: boolean;
  /** Erro vindo da gravação (mostrado dentro do diálogo). */
  error?: string | null;
  onResolve: (choice: ExpiredChoice) => void;
  /** Esc: fecha o diálogo sem mudar nada; a sessão continua aberta. */
  onDismiss: () => void;
}

const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

/** Instante UTC → valor de `datetime-local` (hora do aparelho). */
function toLocalInput(utc: IsoUtc): string {
  return formatInTimeZone(new Date(utc), deviceTimeZone(), "yyyy-MM-dd'T'HH:mm");
}

function clock(utc: IsoUtc): string {
  return formatInTimeZone(new Date(utc), deviceTimeZone(), 'HH:mm');
}

/** Valor de `datetime-local` → instante UTC, ou `null` se inválido. */
function fromLocalInput(value: string): IsoUtc | null {
  const match = DATETIME_RE.exec(value.trim());
  if (!match) return null;
  const [, date, time] = match as unknown as [string, string, string];
  if (!isLocalDate(date)) return null;
  try {
    return localToUtc(date, time, deviceTimeZone()).utc;
  } catch {
    return null;
  }
}

/** Valida o fim informado: entre o início e agora (precisão de minuto do campo). */
function checkManualEnd(session: FocusSession, value: string): { utc: IsoUtc } | { error: string } {
  const utc = fromLocalInput(value);
  if (utc === null) return { error: 'Informe a data e o horário de fim.' };
  const startMinute = Math.floor(Date.parse(session.startedAtUtc) / 60_000) * 60_000;
  if (Date.parse(utc) < startMinute) {
    return { error: `O horário de fim precisa ser depois do início (${clock(session.startedAtUtc)}).` };
  }
  if (Date.parse(utc) > Date.now()) return { error: 'O horário de fim não pode ser depois de agora.' };
  // O minuto do início vale como o próprio início.
  return { utc: Date.parse(utc) < Date.parse(session.startedAtUtc) ? session.startedAtUtc : utc };
}

/**
 * Sessão de foco ativa que passou do horário-alvo (H11). Nada é encerrado sem
 * escolha: registrar até o alvo, informar o fim (entre o início e agora) ou descartar.
 * Abrir foca a primeira opção; Tab circula dentro do diálogo; Esc só fecha.
 */
export function FocusRecovery({ session, busy = false, error = null, onResolve, onDismiss }: FocusRecoveryProps) {
  const target = targetEndsAt(session);
  const [endValue, setEndValue] = useState(() => toLocalInput(target));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onDismiss();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function submitManual(event: Event): void {
    event.preventDefault();
    if (busy) return;
    const result = checkManualEnd(session, endValue);
    if ('error' in result) {
      setFieldError(result.error);
      return;
    }
    setFieldError(null);
    onResolve({ kind: 'manual_end', endedAtUtc: result.utc });
  }

  const shownError = fieldError ?? error;

  return (
    <div class="focus-recovery__backdrop">
      <div
        ref={dialogRef}
        class="focus-recovery"
        role="dialog"
        aria-modal="true"
        aria-labelledby="focus-recovery-titulo"
        aria-describedby="focus-recovery-texto"
        onKeyDown={onKeyDown}
      >
        <h2 id="focus-recovery-titulo">Sessão de foco em aberto</h2>
        <p id="focus-recovery-texto">
          <strong>{session.activityNameSnapshot}</strong> começou às {clock(session.startedAtUtc)}, com horário-alvo às{' '}
          {clock(target)}. Escolha como registrar esta sessão.
        </p>

        <div class="focus-recovery__options">
          <button
            ref={firstRef}
            type="button"
            class="btn btn--primary"
            disabled={busy}
            onClick={() => onResolve({ kind: 'until_target' })}
          >
            Registrar até o horário-alvo
          </button>

          <form class="focus-recovery__manual" onSubmit={submitManual} noValidate>
            <div class="field">
              <label for="focus-recovery-fim">Horário de fim</label>
              <input
                id="focus-recovery-fim"
                type="datetime-local"
                value={endValue}
                onInput={(e) => setEndValue((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={shownError ? 'focus-recovery-erro' : 'focus-recovery-dica'}
              />
              <p id="focus-recovery-dica" class="field__hint">
                Entre o início ({clock(session.startedAtUtc)}) e agora, na hora deste aparelho.
              </p>
            </div>
            <button type="submit" class="btn" disabled={busy}>
              Registrar com o horário informado
            </button>
          </form>

          {shownError && (
            <p id="focus-recovery-erro" role="alert" class="field__error">
              {shownError}
            </p>
          )}

          <button type="button" class="btn btn--danger" disabled={busy} onClick={() => onResolve({ kind: 'discard' })}>
            Descartar sessão
          </button>
          <p class="field__hint">Descartar não registra tempo nem XP.</p>
        </div>
      </div>
    </div>
  );
}
