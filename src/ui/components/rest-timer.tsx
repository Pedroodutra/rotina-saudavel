import { useEffect, useId, useState } from 'preact/hooks';
import { REST_ADD_STEP_SECONDS, restRemainingSeconds, type RestClock } from '../../domain/training/rest';

/** Limites do valor do descanso (os mesmos do assistente de treino). */
export const REST_MIN_SECONDS = 1;
export const REST_MAX_SECONDS = 600;

function formatMmSs(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function remainingNow(clock: RestClock): number {
  return restRemainingSeconds(clock, new Date().toISOString());
}

/** Inteiro de segundos dentro dos limites; `undefined` para qualquer outra coisa ("45,5", "", "0"). */
export function parseRestSeconds(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value >= REST_MIN_SECONDS && value <= REST_MAX_SECONDS ? value : undefined;
}

export interface RestTimerControls {
  onPause: () => void;
  onResume: () => void;
  onAdd: () => void;
  /** Reinicia a contagem com o valor (já validado), que vira o padrão da sessão. */
  onRestart: (plannedSeconds: number) => void;
}

interface RestTimerProps {
  clock: RestClock;
  /** Sem controles: só mostra (timer antigo, sem relógio gravado). */
  controls?: RestTimerControls;
  /**
   * Descanso da 1ª série da sessão (o padrão da sessão ainda está sendo escolhido):
   * o campo pergunta "Quanto tempo descansar?". Nas seguintes, "Mudar o descanso".
   */
  firstOfSession?: boolean;
}

/**
 * Descanso calculado sempre pelos instantes gravados (nunca por contagem):
 * reabrir a tela ou o aparelho dormir não acumula erro. Depois do fim: 00:00.
 * O `timer` não é anunciado a cada segundo (aria-live implícito "off"); só a
 * mudança de estado (pausado, concluído) vai para a região de status.
 */
export function RestTimer({ clock, controls, firstOfSession = true }: RestTimerProps) {
  const baseId = useId();
  const [remaining, setRemaining] = useState(() => remainingNow(clock));
  const [value, setValue] = useState(String(clock.plannedSeconds));
  const [error, setError] = useState<string | null>(null);
  const paused = clock.pauses.some((p) => p.endedAtUtc === undefined);

  useEffect(() => {
    setRemaining(remainingNow(clock));
    if (paused) return undefined;
    const id = setInterval(() => {
      const next = remainingNow(clock);
      setRemaining(next);
      if (next === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [clock]);

  // Descanso novo ou reiniciado: o campo volta para o valor em vigor.
  useEffect(() => {
    setValue(String(clock.plannedSeconds));
    setError(null);
  }, [clock.startedAtUtc, clock.plannedSeconds]);

  function restart(event: Event): void {
    event.preventDefault();
    const seconds = parseRestSeconds(value);
    if (seconds === undefined) {
      setError(`Informe o descanso em segundos inteiros, de ${REST_MIN_SECONDS} a ${REST_MAX_SECONDS}.`);
      return;
    }
    setError(null);
    controls?.onRestart(seconds);
  }

  const done = remaining === 0;
  const status = done ? 'Descanso concluído' : paused ? 'Descanso pausado' : '';
  return (
    <div class={done ? 'rest-timer rest-timer--done' : 'rest-timer'}>
      <span class="rest-timer__label" id={`${baseId}-rotulo`}>
        Descanso
      </span>
      <span class="rest-timer__value" role="timer" aria-labelledby={`${baseId}-rotulo`}>
        {formatMmSs(remaining)}
      </span>
      <p class="rest-timer__status" role="status">
        {status}
      </p>
      {controls && (
        <>
          <div class="rest-timer__actions">
            {paused ? (
              <button type="button" class="btn" onClick={controls.onResume}>
                Retomar
              </button>
            ) : (
              <button type="button" class="btn" disabled={done} onClick={controls.onPause}>
                Pausar
              </button>
            )}
            <button type="button" class="btn" onClick={controls.onAdd}>
              +{REST_ADD_STEP_SECONDS} s
            </button>
          </div>
          <form class="rest-timer__restart" onSubmit={restart} noValidate>
            <label class="field" for={`${baseId}-valor`}>
              <span>{firstOfSession ? 'Quanto tempo descansar? (segundos)' : 'Mudar o descanso (segundos)'}</span>
              <input
                id={`${baseId}-valor`}
                type="number"
                inputMode="numeric"
                min={REST_MIN_SECONDS}
                max={REST_MAX_SECONDS}
                step="1"
                value={value}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${baseId}-erro` : undefined}
                onInput={(e) => setValue(e.currentTarget.value)}
              />
            </label>
            <button type="submit" class="btn">
              Reiniciar
            </button>
            {error && (
              <p role="alert" id={`${baseId}-erro`} class="rest-timer__error">
                {error}
              </p>
            )}
          </form>
        </>
      )}
    </div>
  );
}
