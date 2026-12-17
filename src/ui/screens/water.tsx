import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { DayNotificationPrefs } from '../../data/db';
import { DEFAULT_NOTIFICATION_AMOUNTS_ML } from '../../domain/day-notification';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import {
  dailyWaterTotal,
  validateWaterSettings,
  validateWaterWindow,
  waterWindowTimes,
  type WaterSettings,
  type WaterWindow,
} from '../../domain/water';
import { syncDayNotification } from '../../pwa/notification-sync';
import {
  closeDayNotification,
  notificationSupport,
  requestNotificationPermission,
  showDayNotification,
} from '../../pwa/notifications';
import { parseList } from '../components/time-list-input';
import type { ScreenProps } from '../tabs';
import './health.css';

/** Campos do formulário como texto, do jeito que a pessoa digita. */
interface Form {
  start: string;
  end: string;
  interval: string;
  amount: string;
  quick: string;
  goal: string;
}

const DEFAULT_FORM: Form = { start: '08:00', end: '22:00', interval: '60', amount: '250', quick: '150, 250, 500', goal: '' };

interface Loaded {
  date: LocalDate;
  totalMl: number;
  settings?: WaterSettings;
}

function toNumber(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text);
}

function readWindow(form: Form): WaterWindow {
  return { start: form.start, end: form.end, intervalMinutes: toNumber(form.interval) };
}

function readSettings(form: Form): Omit<WaterSettings, 'recurrencePlanId'> {
  const settings: Omit<WaterSettings, 'recurrencePlanId'> = {
    suggestedAmountMl: toNumber(form.amount),
    quickAmountsMl: parseList(form.quick).map(Number),
  };
  if (form.goal.trim() !== '') settings.dailyGoalMl = toNumber(form.goal);
  return settings;
}

/** Erros da janela e dos ajustes, na linguagem do domínio. Vazio quando está tudo certo. */
function formErrors(form: Form): string[] {
  const window = validateWaterWindow(readWindow(form));
  const settings = validateWaterSettings({ ...readSettings(form), recurrencePlanId: '' });
  return [...(window.ok ? [] : window.errors), ...(settings.ok ? [] : settings.errors)];
}

async function loadWater(data: DataLayer): Promise<{ loaded: Loaded; form?: Form }> {
  const timeZoneId = deviceTimeZone();
  const date = utcToLocalDate(new Date().toISOString(), timeZoneId);
  const [config, logs] = await Promise.all([data.water.getConfig(), data.water.logsOn(date, timeZoneId)]);
  const totalMl = dailyWaterTotal(logs, date, timeZoneId);
  if (!config) return { loaded: { date, totalMl } };

  const { settings, plan } = config;
  const form: Form = {
    ...DEFAULT_FORM,
    amount: String(settings.suggestedAmountMl),
    quick: settings.quickAmountsMl.join(', '),
    goal: settings.dailyGoalMl === undefined ? '' : String(settings.dailyGoalMl),
  };
  if (plan.rule.type === 'daily_window') {
    form.start = plan.rule.start;
    form.end = plan.rule.end;
    form.interval = String(plan.rule.intervalMinutes);
  }
  return { loaded: { date, totalMl, settings }, form };
}

/** Inteiro de ml maior que zero, ou `undefined`. */
function readAmount(text: string): number | undefined {
  const value = toNumber(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

const PERMISSION_DENIED =
  'Sem a permissão de notificação, o app não consegue mostrar a água na barra. Libere em Configurações do Android › Apps › Rotina › Notificações (o caminho pode variar conforme o fabricante), ou nas permissões do site no navegador, e toque de novo.';

/**
 * H21: Água na barra de notificações. A permissão só é pedida no toque do botão.
 * No iPhone (sem botões na notificação) fica só a explicação e o atalho.
 */
function NotificationBar({ data }: ScreenProps) {
  const [support] = useState(notificationSupport);
  const [amounts, setAmounts] = useState<[string, string]>([
    String(DEFAULT_NOTIFICATION_AMOUNTS_ML[0]),
    String(DEFAULT_NOTIFICATION_AMOUNTS_ML[1]),
  ]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (support !== 'supported') return;
    let active = true;
    data.profile
      .get()
      .then((profile) => {
        if (!active) return;
        const saved = profile?.dayNotification?.amountsMl;
        if (saved) setAmounts([String(saved[0]), String(saved[1])]);
        setEnabled(profile?.dayNotification?.enabled === true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [data, support]);

  if (support === 'unsupported') return null;

  function updateAmount(index: 0 | 1) {
    return (e: Event) => {
      const value = (e.currentTarget as HTMLInputElement).value;
      setAmounts((current) => (index === 0 ? [value, current[1]] : [current[0], value]));
      setError(null);
      setStatus('');
    };
  }

  async function show(): Promise<void> {
    if (busy) return;
    const first = readAmount(amounts[0]);
    const second = readAmount(amounts[1]);
    setStatus('');
    if (first === undefined || second === undefined) {
      setError('Cada botão precisa de uma quantidade inteira em ml, maior que zero.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // Pedido logo no toque, antes de qualquer leitura do banco.
      const permission = Notification.permission === 'granted' ? 'granted' : await requestNotificationPermission();
      if (permission !== 'granted') {
        setError(PERMISSION_DENIED);
        return;
      }
      const profile = await data.profile.get();
      const prefs: DayNotificationPrefs = {
        enabled: true,
        amountsMl: [first, second],
        hideDetails: profile?.dayNotification?.hideDetails ?? true,
      };
      await data.profile.update({ dayNotification: prefs });
      setEnabled(true);
      const nowUtc = new Date().toISOString();
      const today = utcToLocalDate(nowUtc, profile?.timeZoneId ?? deviceTimeZone());
      await showDayNotification(await data.daySummary.notificationState(today, nowUtc), nowUtc);
      setStatus('Notificação mostrada na barra.');
    } catch {
      setError('Não foi possível mostrar a notificação. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  async function hide(): Promise<void> {
    if (busy) return;
    setError(null);
    setStatus('');
    setBusy(true);
    try {
      const current = (await data.profile.get())?.dayNotification;
      const prefs: DayNotificationPrefs = {
        enabled: false,
        amountsMl: current?.amountsMl ?? [DEFAULT_NOTIFICATION_AMOUNTS_ML[0], DEFAULT_NOTIFICATION_AMOUNTS_ML[1]],
        hideDetails: current?.hideDetails ?? true,
      };
      await data.profile.update({ dayNotification: prefs });
      setEnabled(false);
      // Sem esperar: o SW pode demorar a responder, e a preferência já está desligada no banco.
      closeDayNotification().catch(() => undefined);
      setStatus('Notificação tirada da barra.');
    } catch {
      setError('Não foi possível tirar a notificação da barra. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="water__notification" aria-labelledby="agua-barra-titulo">
      <h2 id="agua-barra-titulo" class="section-title">
        Barra de notificações
      </h2>
      {support === 'no_actions' ? (
        <p class="muted">
          No iPhone, a notificação do app não tem botões, então não dá para somar água por ela. Para registrar rápido,
          adicione o app à tela de início e abra por lá.
        </p>
      ) : (
        <>
          <p class="muted">
            Uma notificação fixa no topo mostra a água de hoje, com 2 botões para somar sem abrir o app. Tocar no texto
            abre o app em Água.
          </p>
          <ul class="muted">
            <li>São no máximo 2 botões, e não dá para digitar outra quantidade na notificação.</li>
            <li>Você pode dispensar a notificação arrastando. Ela volta ao abrir o app ou ao tocar aqui de novo.</li>
            <li>Na virada do dia, o total recomeça do zero no primeiro toque do dia novo.</li>
          </ul>
          <div class="form__row">
            <div class="field">
              <label for="agua-barra-1">Primeiro botão (ml)</label>
              <input
                id="agua-barra-1"
                type="number"
                inputMode="numeric"
                min={1}
                value={amounts[0]}
                onInput={updateAmount(0)}
              />
            </div>
            <div class="field">
              <label for="agua-barra-2">Segundo botão (ml)</label>
              <input
                id="agua-barra-2"
                type="number"
                inputMode="numeric"
                min={1}
                value={amounts[1]}
                onInput={updateAmount(1)}
              />
            </div>
          </div>
          {error && (
            <p role="alert" class="notice">
              {error}
            </p>
          )}
          <button type="button" class="btn" disabled={busy} onClick={() => void show()}>
            Mostrar na barra de notificações
          </button>
          {enabled && (
            <button type="button" class="btn" disabled={busy} onClick={() => void hide()}>
              Tirar da barra de notificações
            </button>
          )}
          <p role="status" class="muted">
            {status}
          </p>
        </>
      )}
    </section>
  );
}

/** Água (H3): janela de lembretes, registro rápido, total do dia e meta pessoal opcional. */
export function WaterScreen({ data, refreshKey }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [form, setForm] = useState<Form>(DEFAULT_FORM);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);
  // Erros da janela só aparecem depois que a pessoa conclui um campo (blur/change) ou tenta salvar.
  const [showErrors, setShowErrors] = useState(false);

  const reload = useCallback(async (withForm: boolean) => {
    const next = await loadWater(data);
    setLoaded(next.loaded);
    if (withForm && next.form) setForm(next.form);
  }, [data]);

  // O formulário vem só da primeira leitura: leituras seguintes (`refreshKey`) trazem
  // o total e a configuração salva sem apagar o que a pessoa estiver digitando.
  const formLoaded = useRef(false);
  useEffect(() => {
    let active = true;
    loadWater(data)
      .then((next) => {
        if (!active) return;
        setLoaded(next.loaded);
        if (!formLoaded.current && next.form) setForm(next.form);
        formLoaded.current = true;
      })
      .catch(() => {
        if (active && !formLoaded.current) setLoadError('Não foi possível carregar a água. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data, refreshKey]);

  if (!loaded) {
    return (
      <section aria-labelledby="agua-titulo">
        <h1 id="agua-titulo">Água</h1>
        {loadError ? <p role="alert">{loadError}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  const errors = formErrors(form);
  // `waterWindowTimes` lança com janela inválida: só é chamada depois de validar.
  const window = readWindow(form);
  const reminderCount = validateWaterWindow(window).ok ? waterWindowTimes(window).length : undefined;

  function update(field: keyof Form) {
    return (e: Event) => {
      const value = (e.currentTarget as HTMLInputElement).value;
      setForm((current) => ({ ...current, [field]: value }));
      setStatus('');
    };
  }

  /** Campo concluído: `change` (valor confirmado) ou `blur`. Não dispara a cada tecla. */
  const reveal = () => setShowErrors(true);
  const fieldProps = (field: keyof Form) => ({ value: form[field], onInput: update(field), onChange: reveal, onBlur: reveal });

  async function save(e: Event): Promise<void> {
    e.preventDefault();
    setShowErrors(true);
    if (busy || formErrors(form).length > 0) return;
    setBusy(true);
    setSaveError(null);
    try {
      const timeZoneId = deviceTimeZone();
      const today = utcToLocalDate(new Date().toISOString(), timeZoneId);
      await data.water.saveConfig(readWindow(form), readSettings(form), timeZoneId, today);
      await reload(true);
      setStatus('Configuração salva.');
    } catch {
      setSaveError('Não foi possível salvar a configuração. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  async function quickAdd(amountMl: number): Promise<void> {
    setBusy(true);
    setSaveError(null);
    try {
      await data.water.addLog({
        amountMl,
        occurredAtUtc: new Date().toISOString(),
        timeZoneId: deviceTimeZone(),
        source: 'quick_add',
      });
      await reload(false);
      setStatus(`${amountMl} ml registrados.`);
      void syncDayNotification(data, new Date().toISOString());
    } catch {
      setSaveError('Não foi possível salvar o registro. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const { settings, totalMl } = loaded;

  return (
    <section aria-labelledby="agua-titulo">
      <h1 id="agua-titulo">Água</h1>

      <p class="summary">
        <span class="summary__label">Total de hoje</span>
        <span class="summary__value">
          {`${totalMl} ml`}
          {settings?.dailyGoalMl !== undefined && ` de ${settings.dailyGoalMl} ml`}
        </span>
      </p>

      {settings && settings.quickAmountsMl.length > 0 && (
        <div class="water__quick">
          {settings.quickAmountsMl.map((amount) => (
            <button key={amount} type="button" class="btn btn--primary" disabled={busy} onClick={() => quickAdd(amount)}>
              {`Registrar ${amount} ml`}
            </button>
          ))}
        </div>
      )}

      <p role="status" class="muted">
        {status}
      </p>
      {saveError && (
        <p role="alert" class="notice">
          {saveError}
        </p>
      )}

      <h2 class="section-title">Lembretes</h2>
      <form class="form" onSubmit={save} noValidate>
        <div class="form__row">
          <div class="field">
            <label for="agua-inicio">Início</label>
            <input id="agua-inicio" type="time" {...fieldProps('start')} />
          </div>
          <div class="field">
            <label for="agua-fim">Fim</label>
            <input id="agua-fim" type="time" {...fieldProps('end')} />
          </div>
        </div>
        <div class="field">
          <label for="agua-intervalo">Intervalo (minutos)</label>
          <input id="agua-intervalo" type="number" inputMode="numeric" min={15} step={5} {...fieldProps('interval')} />
        </div>

        {reminderCount !== undefined && (
          <p class="water__count" aria-live="polite">
            {`${reminderCount} ${reminderCount === 1 ? 'lembrete' : 'lembretes'} por dia`}
          </p>
        )}

        <div class="field">
          <label for="agua-quantidade">Quantidade por lembrete (ml)</label>
          <input id="agua-quantidade" type="number" inputMode="numeric" min={1} {...fieldProps('amount')} />
        </div>
        <div class="field">
          <label for="agua-rapido">Botões de registro rápido (ml)</label>
          <input
            id="agua-rapido"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            {...fieldProps('quick')}
            aria-describedby="agua-rapido-dica"
           
          />
          <p id="agua-rapido-dica" class="field__hint">
            Separe por vírgula, ex.: 150, 250, 500
          </p>
        </div>
        <div class="field">
          <label for="agua-meta">Meta pessoal por dia (ml, opcional)</label>
          <input
            id="agua-meta"
            type="number"
            inputMode="numeric"
            min={1}
            {...fieldProps('goal')}
            aria-describedby="agua-meta-dica"
           
          />
          <p id="agua-meta-dica" class="field__hint">
            As necessidades de água variam de pessoa para pessoa. Se quiser uma referência, converse com um profissional de
            saúde.
          </p>
        </div>

        {showErrors && errors.length > 0 && (
          <div role="alert" class="notice">
            <ul class="error-list">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}

        <div class="form__actions">
          <button type="submit" class="btn btn--primary" disabled={busy}>
            Salvar
          </button>
        </div>
      </form>

      <NotificationBar data={data} />
    </section>
  );
}
