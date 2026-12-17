import { useEffect, useState } from 'preact/hooks';
import type { XpSummary } from '../../data/repositories/xp-repo';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { ScreenProps } from '../tabs';
import './level.css';

/** Nível e XP (H13): nível, XP total, progresso e % semanal de planos cumpridos. */
export function LevelScreen({ data }: ScreenProps) {
  const [summary, setSummary] = useState<XpSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const today = utcToLocalDate(new Date().toISOString(), deviceTimeZone());
    data.xp
      .summary(today)
      .then((next) => {
        if (active) setSummary(next);
      })
      .catch(() => {
        if (active) setLoadError('Não foi possível carregar o nível. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data]);

  if (!summary) {
    return (
      <section aria-labelledby="nivel-titulo">
        <h1 id="nivel-titulo">Nível</h1>
        {loadError ? (
          <p role="alert" class="notice">
            {loadError}
          </p>
        ) : (
          <p class="muted">Carregando…</p>
        )}
      </section>
    );
  }

  const { level, weeklyAdherencePercent } = summary;
  const next = level.level + 1;
  const remaining = level.nextThreshold - level.totalXp;
  const fill = Math.min(100, Math.max(0, level.progress * 100));

  return (
    <section aria-labelledby="nivel-titulo">
      <h1 id="nivel-titulo">Nível</h1>

      <div class="card level">
        <p class="level__number">{`Nível ${level.level}`}</p>
        <p class="level__total">{`${level.totalXp} XP no total`}</p>
        <div
          class="level__bar"
          role="progressbar"
          aria-label={`Progresso até o nível ${next}`}
          aria-valuemin={level.currentThreshold}
          aria-valuemax={level.nextThreshold}
          aria-valuenow={level.totalXp}
        >
          <div class="level__fill" style={{ width: `${fill}%` }} />
        </div>
        <p class="level__remaining">{`Faltam ${remaining} XP para o nível ${next}`}</p>
      </div>

      {weeklyAdherencePercent !== null && (
        <p class="summary">
          <span class="summary__value">{`${weeklyAdherencePercent}% dos planos da semana cumpridos`}</span>
        </p>
      )}

      <p class="muted">Treinos concluídos e blocos de foco somam XP. O nível acompanha o total acumulado.</p>
    </section>
  );
}
