import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { DaySummaryTarget } from '../../domain/day-summary';
import type { DataNeed } from '../../domain/energy-calibration';
import { needsExpiredConfirmation, validSeconds, type FocusSession } from '../../domain/focus';
import type { MedicationLogStatus } from '../../domain/medication';
import { expandPlan } from '../../domain/recurrence';
import { deviceTimeZone, localToUtc, utcToLocalDate } from '../../domain/time';
import { needsMeasuresCard } from '../../domain/setup';
import { buildTodayView, type TimelineItem, type TodayView } from '../../domain/today';
import type { LocalDate, Occurrence } from '../../domain/types';
import { DaySummaryPanel } from '../components/day-summary-panel';
import { dataNeedText } from '../data-need-text';
import type { ScreenProps } from '../tabs';

interface TodayScreenProps extends ScreenProps {
  /** Leva à aba Treino. Sem ele, "Abrir treino" não navega. */
  onOpenTraining?: () => void;
  /** Leva à aba Foco. Sem ele, "Abrir Foco" não navega. */
  onOpenFocus?: () => void;
  /** Com ele, Hoje mostra o painel do dia (H23); tocar num item leva à tela dele. */
  onOpenSummary?: (target: DaySummaryTarget) => void;
  /** Com ele e sem plano de treino, Hoje mostra o atalho para o assistente (H18). */
  onOpenWizard?: () => void;
  /** Com ele, quem já usava o app vê o cartão de medidas (H17), que abre o cadastro. */
  onCompleteMeasures?: () => void;
}

/** Fim aberto para buscar registros por `recordedAtUtc` (a dose pode ser marcada a qualquer hora). */
const FAR_FUTURE_UTC = '9999-12-31T23:59:59.999Z';

interface Loaded {
  date: LocalDate;
  view: TodayView;
  suggestedWaterMl?: number;
  extras: Extras;
  prompts: Prompts;
}

/** Convites do corte 3, só quando a casca passa o atalho correspondente. */
interface Prompts {
  measuresCard: boolean;
  wizardShortcut: boolean;
}

interface PromptOptions {
  measuresCard: boolean;
  wizardShortcut: boolean;
}

/** Um convite que não carregou simplesmente não aparece (não é um resumo). */
async function loadPrompts(data: DataLayer, options: PromptOptions): Promise<Prompts> {
  const [measuresCard, wizardShortcut] = await Promise.all([
    options.measuresCard
      ? (async () => {
          const [profile, energyEnabled] = await Promise.all([data.profile.get(), data.energy.isEnabled()]);
          return needsMeasuresCard({
            setupStatus: profile?.setupStatus,
            energyEnabled,
            cardDismissed: profile?.measuresCardDismissedAt !== undefined,
          });
        })().catch(() => false)
      : false,
    options.wizardShortcut ? data.training.getActivePlan().then((plan) => plan === undefined, () => false) : false,
  ]);
  return { measuresCard, wizardShortcut };
}

/** Resumos do corte 2 (H14/D-E4), fora da linha do tempo. */
interface Extras {
  focusSession?: FocusSession;
  /** Kcal informadas hoje; ausente se não houver refeição hoje. */
  intakeKcal?: number;
  /** Nível atual; ausente sem nenhum XP. */
  level?: number;
  /** Primeiro pedido de dados do Balanço (só com o módulo ligado). */
  firstNeed?: DataNeed;
  /** Resumos que não carregaram, na ordem da tela (cada um vira um texto discreto). */
  failed: ExtraName[];
}

type ExtraName = 'Foco' | 'Alimentação' | 'XP' | 'Balanço';

/** Cada resumo é independente: uma falha não esconde os outros nem a linha do tempo. */
async function loadExtras(data: DataLayer, date: LocalDate): Promise<Extras> {
  const failed: ExtraName[] = [];
  const safe = <T,>(name: ExtraName, p: Promise<T>): Promise<T | undefined> =>
    p.catch(() => {
      failed.push(name);
      return undefined;
    });
  const [focusSession, totals, xp, firstNeed] = await Promise.all([
    safe('Foco', data.focus.getOpenSession()),
    safe('Alimentação', data.nutrition.totalsBetween(date, date)),
    safe('XP', data.xp.summary(date)),
    safe(
      'Balanço',
      (async () => ((await data.energy.isEnabled()) ? (await data.energy.calibration(date)).needs[0] : undefined))(),
    ),
  ]);
  const order: readonly ExtraName[] = ['Foco', 'Alimentação', 'XP', 'Balanço'];
  const extras: Extras = { failed: order.filter((name) => failed.includes(name)) };
  if (focusSession) extras.focusSession = focusSession;
  const today = totals?.[date];
  if (today) extras.intakeKcal = Math.round(today.energyMilliKcal / 1000);
  if (xp && xp.level.totalXp > 0) extras.level = xp.level.level;
  if (firstNeed) extras.firstNeed = firstNeed;
  return extras;
}

async function loadToday(data: DataLayer, options: PromptOptions): Promise<Loaded> {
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
  const [extras, prompts] = await Promise.all([loadExtras(data, date), loadPrompts(data, options)]);

  const waterOccurrences = waterConfig?.plan.enabled ? expandPlan(waterConfig.plan, date, date) : [];
  const medicationOccurrences = medications
    .filter(({ recurrence }) => recurrence.enabled)
    .flatMap(({ plan, recurrence }) => expandPlan(recurrence, date, date).map((occurrence) => ({ occurrence, plan })));

  const view = buildTodayView(
    { date, nowUtc, waterOccurrences, waterLogs, medicationOccurrences, medicationLogs, nextTraining },
    waterConfig?.settings.dailyGoalMl,
  );
  return waterConfig
    ? { date, view, extras, prompts, suggestedWaterMl: waterConfig.settings.suggestedAmountMl }
    : { date, view, extras, prompts };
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

const INT_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** mm:ss, ou h:mm:ss a partir de 1 hora. */
function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Relógio que avança a cada segundo enquanto `running`; limpa o intervalo ao parar/desmontar. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!running) return undefined;
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, [running]);
  return now;
}

/**
 * Foco aberto. Ativo e ainda no horário-alvo: cronômetro. Já passou do alvo
 * (`needsExpiredConfirmation`): "aguardando confirmação", sem contar tempo — quem
 * decide o fim é a pessoa, na aba Foco.
 */
function FocusInProgress({ session, onOpen }: { session: FocusSession; onOpen: () => void }) {
  // Recalculado a cada renderização (o relógio renderiza a cada segundo): ao vencer, o relógio para.
  const expired = needsExpiredConfirmation(session, new Date().toISOString());
  const now = useNow(session.status === 'active' && !expired);
  const nowUtc = new Date(now).toISOString();
  return (
    <section class="card today__focus" aria-labelledby="hoje-foco-titulo">
      <h2 id="hoje-foco-titulo" class="card__title">
        {expired ? 'Foco aguardando confirmação' : 'Foco em andamento'}
      </h2>
      <p>
        {session.activityNameSnapshot}
        {session.status === 'paused' && <span class="muted"> (pausado)</span>}
      </p>
      {expired ? (
        <p class="muted">O tempo-alvo terminou. Abra o Foco para confirmar quando a sessão acabou.</p>
      ) : (
        <p role="timer" aria-live="off" aria-label={`Tempo válido de ${session.activityNameSnapshot}`}>
          {formatElapsed(validSeconds(session, nowUtc))}
        </p>
      )}
      <div class="card__actions">
        <button type="button" class="btn btn--primary" onClick={onOpen}>
          Abrir Foco
        </button>
      </div>
    </section>
  );
}

/** Linha do tempo do dia (H6), com ação rápida em cada item. Abrir a tela não grava nada. */
export function TodayScreen({
  data,
  onOpenTraining,
  onOpenFocus,
  onOpenSummary,
  onOpenWizard,
  onCompleteMeasures,
  refreshKey,
}: TodayScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const wantsCard = onCompleteMeasures !== undefined;
  const wantsShortcut = onOpenWizard !== undefined;

  const reload = useCallback(async () => {
    const next = await loadToday(data, { measuresCard: wantsCard, wizardShortcut: wantsShortcut });
    setLoaded(next);
  }, [data, wantsCard, wantsShortcut]);

  useEffect(() => {
    let active = true;
    loadToday(data, { measuresCard: wantsCard, wizardShortcut: wantsShortcut })
      .then((next) => {
        if (active) setLoaded(next);
      })
      .catch(() => {
        if (active) setError('Não foi possível carregar o dia. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data, wantsCard, wantsShortcut, refreshKey]);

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
        <h1 id="hoje-titulo" tabIndex={-1}>Hoje</h1>
        {error ? <p role="alert">{error}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  const { view, date, suggestedWaterMl, extras, prompts } = loaded;

  async function dismissMeasuresCard(): Promise<void> {
    setBusyKey('measures-card');
    setError(null);
    try {
      await data.profile.update({ measuresCardDismissedAt: new Date().toISOString() });
      setLoaded((current) => current && { ...current, prompts: { ...current.prompts, measuresCard: false } });
    } catch {
      setError('Não foi possível dispensar o cartão. Tente de novo.');
    } finally {
      setBusyKey(null);
    }
  }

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
      <h1 id="hoje-titulo" tabIndex={-1}>Hoje</h1>
      <p class="muted today__date">{formatDate(date)}</p>

      {onOpenSummary && <DaySummaryPanel data={data} onOpen={onOpenSummary} refreshKey={refreshKey} />}

      {onCompleteMeasures && prompts.measuresCard && (
        <section class="card today__measures" aria-labelledby="hoje-medidas-titulo">
          <h2 id="hoje-medidas-titulo" class="card__title">
            Complete suas medidas para ligar o Balanço
          </h2>
          <p>Altura, ano de nascimento, peso, sexo da fórmula e atividade. Uma por vez, e dá para pular.</p>
          <div class="card__actions">
            <button type="button" class="btn btn--primary" onClick={onCompleteMeasures}>
              Completar medidas
            </button>
            <button
              type="button"
              class="btn"
              disabled={busyKey === 'measures-card'}
              onClick={() => void dismissMeasuresCard()}
            >
              Dispensar
            </button>
          </div>
        </section>
      )}

      {onOpenWizard && prompts.wizardShortcut && (
        <div class="card__actions today__wizard">
          <button type="button" class="btn" onClick={onOpenWizard}>
            Montar treino com o assistente
          </button>
        </div>
      )}

      <p class="summary">
        <span class="summary__label">Água registrada hoje</span>
        <span class="summary__value">
          {view.waterTotalMl} ml{view.waterGoalMl !== undefined && ` de ${view.waterGoalMl} ml`}
        </span>
      </p>

      {extras.intakeKcal !== undefined && (
        <p class="summary">
          <span class="summary__label">Ingestão informada hoje</span>
          <span class="summary__value">{INT_FMT.format(extras.intakeKcal)} kcal</span>
        </p>
      )}

      {extras.level !== undefined && (
        <p class="summary">
          <span class="summary__label">Nível {extras.level}</span>
        </p>
      )}

      {extras.focusSession && <FocusInProgress session={extras.focusSession} onOpen={() => onOpenFocus?.()} />}

      {extras.firstNeed && (
        <section class="card today__need" aria-labelledby="hoje-estimativa-titulo">
          <h2 id="hoje-estimativa-titulo" class="card__title">Para melhorar a estimativa</h2>
          <p>{dataNeedText(extras.firstNeed)}</p>
        </section>
      )}

      {extras.failed.map((name) => (
        <p key={name} class="muted today__extra-error">
          Não foi possível carregar o resumo de {name}.
        </p>
      ))}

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
