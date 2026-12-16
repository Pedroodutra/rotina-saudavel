import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { MedicationLogStatus } from '../../domain/medication';
import { expandPlan } from '../../domain/recurrence';
import { deviceTimeZone, localToUtc, utcToLocalDate } from '../../domain/time';
import { buildTodayView, type TimelineItem, type TodayView } from '../../domain/today';
import type { LocalDate, Occurrence } from '../../domain/types';
import type { ScreenProps } from '../tabs';

interface TodayScreenProps extends ScreenProps {
  /** Leva à aba Treino. Sem ele, "Abrir treino" não navega. */
  onOpenTraining?: () => void;
}

/** Fim aberto para buscar registros por `recordedAtUtc` (a dose pode ser marcada a qualquer hora). */
const FAR_FUTURE_UTC = '9999-12-31T23:59:59.999Z';

interface Loaded {
  date: LocalDate;
  view: TodayView;
  suggestedWaterMl?: number;
}

async function loadToday(data: DataLayer): Promise<Loaded> {
  const timeZoneId = deviceTimeZone();
  const nowUtc = new Date().toISOString();
  const date = utcToLocalDate(nowUtc, timeZoneId);
  const dayStartUtc = localToUtc(date, '00:00', timeZoneId).utc;

  const [waterConfig, waterLogs, medications, medicationLogs, nextTraining] = await Promise.all([
    data.water.getConfig(),
    data.water.logsOn(date, timeZoneId),
    data.medication.listActive(),
    data.medication.logsBetween(dayStartUtc, FAR_FUTURE_UTC),
    data.training.nextOccurrence(date),
  ]);

  const waterOccurrences = waterConfig?.plan.enabled ? expandPlan(waterConfig.plan, date, date) : [];
  const medicationOccurrences = medications
    .filter(({ recurrence }) => recurrence.enabled)
    .flatMap(({ plan, recurrence }) => expandPlan(recurrence, date, date).map((occurrence) => ({ occurrence, plan })));

  const view = buildTodayView(
    { date, nowUtc, waterOccurrences, waterLogs, medicationOccurrences, medicationLogs, nextTraining },
    waterConfig?.settings.dailyGoalMl,
  );
  return waterConfig ? { date, view, suggestedWaterMl: waterConfig.settings.suggestedAmountMl } : { date, view };
}

const ANSWER_LABEL: Record<MedicationLogStatus, string> = {
  taken: 'Registrado: tomei',
  taken_late: 'Registrado: tomei com atraso',
  not_taken: 'Registrado: não tomei',
};

const DATE_FMT = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function formatDate(date: LocalDate): string {
  return DATE_FMT.format(new Date(`${date}T12:00:00.000Z`));
}

/** Linha do tempo do dia (H6), com ação rápida em cada item. Abrir a tela não grava nada. */
export function TodayScreen({ data, onOpenTraining }: TodayScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const next = await loadToday(data);
    setLoaded(next);
  }, [data]);

  useEffect(() => {
    let active = true;
    loadToday(data)
      .then((next) => {
        if (active) setLoaded(next);
      })
      .catch(() => {
        if (active) setError('Não foi possível carregar o dia. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data]);

  async function act(key: string, action: () => Promise<unknown>): Promise<void> {
    setBusyKey(key);
    setError(null);
    try {
      await action();
      await reload();
    } catch {
      setError('Não foi possível salvar o registro. Tente de novo.');
    } finally {
      setBusyKey(null);
    }
  }

  function logWater(occurrence: Occurrence, amountMl: number): Promise<void> {
    return act(occurrence.occurrenceKey, () =>
      data.water.addLog({
        amountMl,
        occurredAtUtc: new Date().toISOString(),
        timeZoneId: deviceTimeZone(),
        source: 'reminder',
        occurrenceKey: occurrence.occurrenceKey,
      }),
    );
  }

  function answerDose(occurrence: Occurrence, status: MedicationLogStatus): Promise<void> {
    return act(occurrence.occurrenceKey, () => data.medication.record(occurrence, status, new Date().toISOString()));
  }

  if (!loaded) {
    return (
      <section aria-labelledby="hoje-titulo">
        <h1 id="hoje-titulo">Hoje</h1>
        {error ? <p role="alert">{error}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  const { view, date, suggestedWaterMl } = loaded;

  function renderItem(item: TimelineItem) {
    if (item.kind === 'training') {
      const { occurrence } = item;
      return (
        <li key={occurrence.occurrenceKey} class="card card--training">
          <div class="card__head">
            <span class="tag">Treino</span>
            <span class="card__when">{occurrence.localDate === date ? 'Hoje' : formatDate(occurrence.localDate)}</span>
          </div>
          <p class="card__title">{occurrence.dayLabel}</p>
          <div class="card__actions">
            <button type="button" class="btn btn--primary" onClick={() => onOpenTraining?.()}>
              Abrir treino
            </button>
          </div>
        </li>
      );
    }

    const { occurrence } = item;
    const busy = busyKey === occurrence.occurrenceKey;
    const time = <span class="card__time">{occurrence.resolvedLocalTime}</span>;

    if (item.kind === 'water_reminder') {
      return (
        <li key={occurrence.occurrenceKey} class={item.logged ? 'card card--done' : 'card'}>
          <div class="card__head">
            {time}
            <span class="tag">Água</span>
          </div>
          {item.logged ? (
            <p class="card__status card__status--done">Registrado</p>
          ) : (
            suggestedWaterMl !== undefined && (
              <div class="card__actions">
                <button type="button" class="btn" disabled={busy} onClick={() => logWater(occurrence, suggestedWaterMl)}>
                  Registrar {suggestedWaterMl} ml
                </button>
              </div>
            )
          )}
        </li>
      );
    }

    const { plan, response } = item;
    // Descrição acessível dos botões: o leitor de tela diz de qual remédio e horário é cada "Tomei".
    const descId = `dose-${occurrence.occurrenceKey.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    return (
      <li key={occurrence.occurrenceKey} class={response.kind === 'answered' ? 'card card--done' : 'card'}>
        <div class="card__head">
          {time}
          <span class="tag">Remédio</span>
        </div>
        <p class="card__title" id={descId}>
          {plan.name} <span class="visually-hidden">às {occurrence.localTime}</span>
        </p>
        {plan.instructions.trim() !== '' && <p class="card__detail">{plan.instructions}</p>}
        {response.kind === 'answered' ? (
          <p class="card__status card__status--done">{ANSWER_LABEL[response.status]}</p>
        ) : (
          <>
            {response.kind === 'no_response' && <p class="card__status">Sem resposta registrada</p>}
            <div class="card__actions">
              <button type="button" class="btn" disabled={busy} aria-describedby={descId} onClick={() => answerDose(occurrence, 'taken')}>
                Tomei
              </button>
              {response.kind === 'no_response' && (
                <button type="button" class="btn" disabled={busy} aria-describedby={descId} onClick={() => answerDose(occurrence, 'taken_late')}>
                  Tomei com atraso
                </button>
              )}
              <button type="button" class="btn" disabled={busy} aria-describedby={descId} onClick={() => answerDose(occurrence, 'not_taken')}>
                Não tomei
              </button>
            </div>
          </>
        )}
      </li>
    );
  }

  return (
    <section aria-labelledby="hoje-titulo">
      <h1 id="hoje-titulo">Hoje</h1>
      <p class="muted today__date">{formatDate(date)}</p>

      <p class="summary">
        <span class="summary__label">Água registrada hoje</span>
        <span class="summary__value">
          {view.waterTotalMl} ml{view.waterGoalMl !== undefined && ` de ${view.waterGoalMl} ml`}
        </span>
      </p>

      {error && <p role="alert" class="notice">{error}</p>}

      {view.items.length === 0 ? (
        <p class="empty">
          Nada planejado para hoje. Você pode configurar água, remédios e treino nas outras abas.
        </p>
      ) : (
        <ul class="timeline" aria-label="Linha do tempo de hoje">
          {view.items.map(renderItem)}
        </ul>
      )}
    </section>
  );
}
