import { formatInTimeZone } from 'date-fns-tz';
import { useEffect, useRef, useState } from 'preact/hooks';
import { targetEndsAt, type ExpiredChoice, type FocusSession } from '../../domain/focus';
import { deviceTimeZone, isLocalDate, localToUtc } from '../../domain/time';
import type { IsoUtc, TimeZoneId } from '../../domain/types';

interface FocusRecoveryProps {
  session: FocusSession;
  busy?: boolean;
  /** Erro vindo da gravação (mostrado dentro do diálogo). */
  error?: string | null;
  /**
   * Horário digitado, guardado pelo componente pai para sobreviver a fechar
   * (Esc) e reabrir. Sem ele, o campo começa no horário-alvo.
   */
  endValue?: string;
  onEndValueChange?: (value: string) => void;
  onResolve: (choice: ExpiredChoice) => void;
  /** Esc: fecha o diálogo sem mudar nada; a sessão continua aberta. */
  onDismiss: () => void;
}

/** `datetime-local`: minutos, com segundos (e milissegundos) opcionais. */
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const MINUTE_MS = 60_000;

/** Instante UTC → valor de `datetime-local` no fuso da sessão. */
function toLocalInput(utc: IsoUtc, timeZoneId: TimeZoneId): string {
  return formatInTimeZone(new Date(utc), timeZoneId, "yyyy-MM-dd'T'HH:mm");
}

function clock(utc: IsoUtc, timeZoneId: TimeZoneId): string {
  return formatInTimeZone(new Date(utc), timeZoneId, 'HH:mm');
}

/**
 * Valor de `datetime-local` → instantes UTC possíveis (em ordem), ou `[]` se
 * inválido. Na hora repetida do fim do horário de verão vêm as duas ocorrências.
 */
function fromLocalInput(value: string, timeZoneId: TimeZoneId): number[] {
  const match = DATETIME_RE.exec(value.trim());
  if (!match) return [];
  const [, date, time, secText] = match as unknown as [string, string, string, string | undefined];
  if (!isLocalDate(date)) return [];
  const seconds = secText === undefined ? 0 : Number(secText);
  if (seconds > 59) return [];
  let first: number;
  try {
    first = Date.parse(localToUtc(date, time, timeZoneId).utc);
  } catch {
    return [];
  }
  const wall = `${date}T${time}`;
  const candidates = [first];
  // Segunda ocorrência da mesma hora de parede (transições de 1 h ou de 30 min).
  for (const minutes of [60, 30]) {
    const other = first + minutes * MINUTE_MS;
    if (formatInTimeZone(new Date(other), timeZoneId, "yyyy-MM-dd'T'HH:mm") === wall) {
      candidates.push(other);
      break;
    }
  }
  return candidates.map((c) => c + seconds * 1000);
}

/** Valida o fim informado: entre o início e agora (o minuto do início vale como o início). */
function checkManualEnd(session: FocusSession, value: string): { utc: IsoUtc } | { error: string } {
  const candidates = fromLocalInput(value, session.timeZoneId);
  if (candidates.length === 0) return { error: 'Informe a data e o horário de fim.' };
  const startMs = Date.parse(session.startedAtUtc);
  const startMinute = Math.floor(startMs / MINUTE_MS) * MINUTE_MS;
  const chosen = candidates.find((c) => c >= startMinute);
  if (chosen === undefined) {
    return { error: `O horário de fim precisa ser depois do início (${clock(session.startedAtUtc, session.timeZoneId)}).` };
  }
  if (chosen > Date.now()) return { error: 'O horário de fim não pode ser depois de agora.' };
  return { utc: chosen < startMs ? session.startedAtUtc : new Date(chosen).toISOString() };
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled])';

/**
 * Sessão de foco ativa que passou do horário-alvo (H11). Nada é encerrado sem
 * escolha: registrar até o alvo, informar o fim (entre o início e agora) ou descartar.
 * Abrir foca a primeira opção; Tab circula dentro do diálogo; Esc só fecha.
 * O teclado é tratado no documento: a armadilha de foco e o Esc continuam
 * valendo mesmo quando o botão focado fica desabilitado durante a gravação.
 */
export function FocusRecovery({
  session,
  busy = false,
  error = null,
  endValue: controlledEnd,
  onEndValueChange,
  onResolve,
  onDismiss,
}: FocusRecoveryProps) {
  const zone = session.timeZoneId;
  const target = targetEndsAt(session);
  const [ownEnd, setOwnEnd] = useState(() => toLocalInput(target, zone));
  const endValue = controlledEnd ?? ownEnd;
  const [fieldError, setFieldError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const latest = useRef({ busy, onDismiss });
  latest.current = { busy, onDismiss };
  const wasBusy = useRef(busy);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  // Fim da gravação: o foco volta para a primeira opção.
  useEffect(() => {
    if (wasBusy.current && !busy) firstRef.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!latest.current.busy) latest.current.onDismiss();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (!active || !focusable.includes(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  function changeEnd(value: string): void {
    setOwnEnd(value);
    onEndValueChange?.(value);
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
  const sameZone = zone === deviceTimeZone();
  const zoneText = sameZone ? 'na hora deste aparelho' : `no fuso da sessão (${zone})`;

  return (
    <div class="focus-recovery__backdrop">
      <div
        ref={dialogRef}
        class="focus-recovery"
        role="dialog"
        aria-modal="true"
        aria-labelledby="focus-recovery-titulo"
        aria-describedby="focus-recovery-texto"
      >
        <h2 id="focus-recovery-titulo">Sessão de foco em aberto</h2>
        <p id="focus-recovery-texto">
          <strong>{session.activityNameSnapshot}</strong> começou às {clock(session.startedAtUtc, zone)}, com horário-alvo às{' '}
          {clock(target, zone)}
          {sameZone ? '' : ` (fuso ${zone})`}. Escolha como registrar esta sessão.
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
                onInput={(e) => changeEnd((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={shownError ? 'focus-recovery-erro' : 'focus-recovery-dica'}
              />
              <p id="focus-recovery-dica" class="field__hint">
                Entre o início ({clock(session.startedAtUtc, zone)}) e agora, {zoneText}.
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
