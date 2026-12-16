import { useEffect, useState } from 'preact/hooks';
import { restRemainingSeconds } from '../../domain/training/sets';
import type { RestTimer as RestTimerData } from '../../domain/training/types';

function formatMmSs(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function remainingNow(timer: RestTimerData): number {
  return restRemainingSeconds(timer, new Date().toISOString());
}

/**
 * Descanso calculado sempre pelo `endsAtUtc` absoluto (nunca por contagem):
 * reabrir a tela ou o aparelho dormir não acumula erro. Depois do fim: 00:00.
 */
export function RestTimer({ timer }: { timer: RestTimerData }) {
  const [remaining, setRemaining] = useState(() => remainingNow(timer));

  useEffect(() => {
    setRemaining(remainingNow(timer));
    const id = setInterval(() => {
      const next = remainingNow(timer);
      setRemaining(next);
      if (next === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [timer.startedAtUtc, timer.endsAtUtc]);

  const done = remaining === 0;
  return (
    <div class={done ? 'rest-timer rest-timer--done' : 'rest-timer'}>
      <span class="rest-timer__label" id="rest-timer-rotulo">
        Descanso
      </span>
      <span class="rest-timer__value" role="timer" aria-labelledby="rest-timer-rotulo">
        {formatMmSs(remaining)}
      </span>
      <p class="rest-timer__status" role="status">
        {done ? 'Descanso concluído' : ''}
      </p>
    </div>
  );
}
