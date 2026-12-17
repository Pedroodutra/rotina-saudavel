import { useEffect, useId, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { DaySummaryItem, DaySummaryTarget } from '../../domain/day-summary';
import type { Streak } from '../../domain/streak';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { ScreenProps } from '../tabs';

interface DaySummaryPanelProps extends ScreenProps {
  /** Tocar num item leva à tela dele. */
  onOpen: (target: DaySummaryTarget) => void;
}

interface Loaded {
  items: DaySummaryItem[];
  /** Só com `profile.streakEnabled === true`. */
  streak: Streak | undefined;
}

/** Hoje no fuso do perfil (o mesmo que o repositório usa para refeições e remédios). */
async function load(data: DataLayer): Promise<Loaded> {
  const nowUtc = new Date().toISOString();
  const profile = await data.profile.get();
  const today = utcToLocalDate(nowUtc, profile?.timeZoneId ?? deviceTimeZone());
  const [summary, streak] = await Promise.all([
    data.daySummary.summary(today, nowUtc),
    profile?.streakEnabled === true ? data.daySummary.streak(today) : Promise.resolve(undefined),
  ]);
  return { items: summary.items, streak };
}

function days(n: number): string {
  return n === 1 ? '1 dia' : `${n} dias`;
}

function ItemList({ label, items, onOpen }: { label: string; items: DaySummaryItem[]; onOpen: (t: DaySummaryTarget) => void }) {
  const id = useId();
  if (items.length === 0) return null;
  return (
    <div class="day-summary__group">
      <h3 id={id} class="day-summary__subtitle">
        {label}
      </h3>
      <ul class="day-summary__list" aria-labelledby={id}>
        {items.map((item) => (
          <li key={`${item.target}-${item.label}`}>
            <button
              type="button"
              class={`btn day-summary__item${item.done ? ' day-summary__item--done' : ''}`}
              onClick={() => onOpen(item.target)}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Painel "Hoje" (H23): pendente e feito, e o contador de dias seguidos se ligado. */
export function DaySummaryPanel({ data, onOpen, refreshKey }: DaySummaryPanelProps) {
  const titleId = useId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    load(data).then(
      (result) => {
        if (active) setLoaded(result);
      },
      () => {
        if (active) setError('Não foi possível carregar o resumo de hoje agora.');
      },
    );
    return () => {
      active = false;
    };
  }, [data, refreshKey]);

  const pending = loaded?.items.filter((i) => !i.done) ?? [];
  const done = loaded?.items.filter((i) => i.done) ?? [];
  const streak = loaded?.streak;

  return (
    <section class="card day-summary" aria-labelledby={titleId}>
      <h2 id={titleId} class="day-summary__title">
        Hoje
      </h2>
      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
      {!loaded && !error && <p class="muted">Carregando…</p>}
      {loaded && (
        <>
          <ItemList label="Pendente" items={pending} onOpen={onOpen} />
          <ItemList label="Feito" items={done} onOpen={onOpen} />
          {streak && (streak.current > 0 || streak.best > 0) && (
            <p class="day-summary__streak">
              {streak.current > 0 && <span>{`${days(streak.current)} com o dia registrado`}</span>}
              {streak.best > 0 && <span class="muted">{`Melhor sequência: ${days(streak.best)}`}</span>}
            </p>
          )}
        </>
      )}
    </section>
  );
}
