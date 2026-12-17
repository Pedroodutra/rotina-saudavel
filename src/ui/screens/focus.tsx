import { formatInTimeZone } from 'date-fns-tz';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import {
  MAX_FOCUS_NAME_LENGTH,
  needsExpiredConfirmation,
  validSeconds,
  type ExpiredChoice,
  type FocusPlan,
  type FocusSession,
  type FocusWeekSummary,
} from '../../domain/focus';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, Weekday } from '../../domain/types';
import { weekDates } from '../../domain/week';
import { FocusRecovery } from '../components/focus-recovery';
import { SettingsConfirm } from '../components/settings-confirm';
import type { ScreenProps } from '../tabs';
import './health.css';
import './settings.css';
import './nutrition.css';
import './focus.css';

const WEEKDAYS: ReadonlyArray<{ day: Weekday; label: string; short: string }> = [
  { day: 1, label: 'Segunda', short: 'seg' },
  { day: 2, label: 'Terça', short: 'ter' },
  { day: 3, label: 'Quarta', short: 'qua' },
  { day: 4, label: 'Quinta', short: 'qui' },
  { day: 5, label: 'Sexta', short: 'sex' },
  { day: 6, label: 'Sábado', short: 'sáb' },
  { day: 0, label: 'Domingo', short: 'dom' },
];

const ALL_DAYS: Weekday[] = WEEKDAYS.map((w) => w.day);
/** Teto da duração-alvo no formulário: 24 h. */
const MAX_TARGET_MIN = 24 * 60;
/** Teto da meta semanal: a semana inteira. */
const MAX_WEEKLY_MIN = 7 * 24 * 60;

const nowUtc = (): IsoUtc => new Date().toISOString();

function today(): LocalDate {
  return utcToLocalDate(nowUtc(), deviceTimeZone());
}

function clock(utc: IsoUtc, timeZoneId: string = deviceTimeZone()): string {
  return formatInTimeZone(new Date(utc), timeZoneId, 'HH:mm');
}

function shortDate(date: LocalDate): string {
  const [, m, d] = date.split('-');
  return `${d}/${m}`;
}

/** mm:ss abaixo de uma hora; h:mm:ss a partir dela. */
function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const minutes = (seconds: number): number => Math.floor(seconds / 60);

function daysText(days: readonly Weekday[]): string {
  if (days.length === 0) return 'sem dias definidos';
  if (days.length === 7) return 'todos os dias';
  return WEEKDAYS.filter((w) => days.includes(w.day))
    .map((w) => w.short)
    .join(', ');
}

// ---------- Carga ----------

interface Loaded {
  date: LocalDate;
  plans: FocusPlan[];
  /** Inclui arquivados: nomes do histórico. */
  allPlans: FocusPlan[];
  open?: FocusSession;
  summary: FocusWeekSummary[];
  /** Sessões concluídas da semana, da mais recente para a mais antiga. */
  sessions: FocusSession[];
}

async function loadFocus(data: DataLayer): Promise<Loaded> {
  const date = today();
  const week = weekDates(date);
  const from = week[0] ?? date;
  const to = week[week.length - 1] ?? date;
  const repo = data.focus;
  const [plans, allPlans, open, summary, sessions] = await Promise.all([
    repo.listPlans(),
    repo.listPlans(true),
    repo.getOpenSession(),
    repo.weekSummary(date),
    repo.sessionsBetween(from, to),
  ]);
  const loaded: Loaded = {
    date,
    plans: [...plans].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    allPlans,
    summary,
    sessions: sessions
      .filter((s) => s.status === 'completed')
      .sort((a, b) => Date.parse(b.startedAtUtc) - Date.parse(a.startedAtUtc)),
  };
  if (open) loaded.open = open;
  return loaded;
}

// ---------- Formulário do plano ----------

interface PlanForm {
  name: string;
  targetMin: string;
  weekdays: Weekday[];
  weeklyMin: string;
}

const EMPTY_FORM: PlanForm = { name: '', targetMin: '', weekdays: ALL_DAYS, weeklyMin: '' };

function planToForm(plan: FocusPlan): PlanForm {
  return {
    name: plan.name,
    targetMin: String(Math.round(plan.targetDurationSeconds / 60)),
    weekdays: [...plan.weekdays],
    weeklyMin: plan.weeklyTargetSeconds === undefined ? '' : String(Math.round(plan.weeklyTargetSeconds / 60)),
  };
}

type PlanField = 'name' | 'targetMin' | 'weeklyMin';

/** Minutos inteiros (aceita só dígitos, com sinal opcional para detectar negativos). */
function parseMinutes(text: string): number {
  const t = text.trim();
  return /^-?\d+$/.test(t) ? Number(t) : Number.NaN;
}

function readPlan(form: PlanForm): {
  errors: Partial<Record<PlanField, string>>;
  plan?: { name: string; targetDurationSeconds: number; weekdays: Weekday[]; weeklyTargetSeconds?: number };
} {
  const errors: Partial<Record<PlanField, string>> = {};
  const name = form.name.trim();
  if (name === '') errors.name = 'Informe o nome da atividade.';
  else if (name.length > MAX_FOCUS_NAME_LENGTH) {
    errors.name = `O nome da atividade deve ter no máximo ${MAX_FOCUS_NAME_LENGTH} caracteres.`;
  }
  const target = parseMinutes(form.targetMin);
  if (!(Number.isInteger(target) && target > 0 && target <= MAX_TARGET_MIN)) {
    errors.targetMin = `A duração-alvo deve ser um número inteiro de minutos, de 1 a ${MAX_TARGET_MIN}.`;
  }
  let weekly: number | undefined;
  if (form.weeklyMin.trim() !== '') {
    weekly = parseMinutes(form.weeklyMin);
    if (!(Number.isInteger(weekly) && weekly >= 0 && weekly <= MAX_WEEKLY_MIN)) {
      errors.weeklyMin = `A meta semanal deve ser um número inteiro de minutos, de 0 a ${MAX_WEEKLY_MIN}, ou ficar em branco.`;
    }
  }
  if (Object.keys(errors).length > 0) return { errors };
  return {
    errors,
    plan: {
      name,
      targetDurationSeconds: target * 60,
      weekdays: WEEKDAYS.map((w) => w.day).filter((d) => form.weekdays.includes(d)),
      ...(weekly === undefined ? {} : { weeklyTargetSeconds: weekly * 60 }),
    },
  };
}

interface PlanEditorProps {
  editing?: FocusPlan;
  busy: boolean;
  onSave: (plan: NonNullable<ReturnType<typeof readPlan>['plan']>) => Promise<boolean>;
  onCancel: () => void;
}

function PlanEditor({ editing, busy, onSave, onCancel }: PlanEditorProps) {
  const [form, setForm] = useState<PlanForm>(() => (editing ? planToForm(editing) : EMPTY_FORM));
  const [errors, setErrors] = useState<Partial<Record<PlanField, string>>>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const prefix = editing ? `foco-editar-${editing.id}` : 'foco-novo';
  const titleId = `${prefix}-titulo`;

  useEffect(() => {
    if (editing) nameRef.current?.focus();
  }, [editing]);

  const text = (field: PlanField) => (e: Event) => {
    const value = (e.currentTarget as HTMLInputElement).value;
    setForm((f) => ({ ...f, [field]: value }));
  };

  function toggleDay(day: Weekday, checked: boolean): void {
    setForm((f) => ({ ...f, weekdays: checked ? [...f.weekdays.filter((d) => d !== day), day] : f.weekdays.filter((d) => d !== day) }));
  }

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const result = readPlan(form);
    setErrors(result.errors);
    if (!result.plan) return;
    const ok = await onSave(result.plan);
    if (ok && !editing) {
      setForm(EMPTY_FORM);
      setErrors({});
    }
  }

  const messages = Object.values(errors);
  const errorId = `${prefix}-erros`;
  const invalid = (field: PlanField) =>
    errors[field] ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};

  return (
    <section aria-labelledby={titleId} class="focus__block">
      <h2 id={titleId} class="section-title">
        {editing ? 'Editar plano' : 'Novo plano de foco'}
      </h2>
      {!editing && <p class="field__hint">Escolha uma atividade, quanto tempo cada sessão costuma durar e, se quiser, uma meta para a semana.</p>}
      <form class="form" onSubmit={submit} noValidate>
        <div class="field">
          <label for={`${prefix}-nome`}>Nome da atividade</label>
          <input
            ref={nameRef}
            id={`${prefix}-nome`}
            type="text"
            autoComplete="off"
            maxLength={MAX_FOCUS_NAME_LENGTH + 20}
            value={form.name}
            onInput={text('name')}
            {...invalid('name')}
          />
        </div>
        <div class="form__row">
          <div class="field">
            <label for={`${prefix}-duracao`}>Duração-alvo (min)</label>
            <input
              id={`${prefix}-duracao`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={form.targetMin}
              onInput={text('targetMin')}
              {...invalid('targetMin')}
            />
          </div>
          <div class="field">
            <label for={`${prefix}-meta`}>Meta semanal (min)</label>
            <input
              id={`${prefix}-meta`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={form.weeklyMin}
              onInput={text('weeklyMin')}
              aria-describedby={errors.weeklyMin ? errorId : `${prefix}-meta-dica`}
              aria-invalid={errors.weeklyMin ? true : undefined}
            />
            <p id={`${prefix}-meta-dica`} class="field__hint">
              Opcional. Deixe em branco para não usar.
            </p>
          </div>
        </div>
        <fieldset class="weekdays">
          <legend>Dias da semana</legend>
          <div class="weekdays__options">
            {WEEKDAYS.map(({ day, label }) => (
              <label key={day} class="weekdays__option">
                <input type="checkbox" checked={form.weekdays.includes(day)} onChange={(e) => toggleDay(day, e.currentTarget.checked)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {messages.length > 0 && (
          <div id={errorId} role="alert" class="field__error">
            <ul class="error-list">
              {messages.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        <div class="form__actions">
          <button type="submit" class="btn btn--primary" disabled={busy}>
            Salvar plano
          </button>
          {editing && (
            <button type="button" class="btn" onClick={onCancel}>
              Cancelar edição
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

// ---------- Cronômetro ----------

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

/** Aviso único quando a sessão passa do alvo com a tela aberta. */
const EXPIRED_NOTICE = 'O horário-alvo passou. Escolha como registrar.';
/** Ação gravada, mas a releitura falhou: a tela pode estar desatualizada. */
const RELOAD_FAILED = 'Salvo, mas não foi possível atualizar a tela.';
/** Intervalo de checagem da virada do dia local (semana do histórico). */
const DAY_CHECK_MS = 1000;

type FocusTarget = 'pause' | 'resume' | 'history';

// ---------- Tela ----------

/** Foco (H11): planos, cronômetro com pausas, recuperação de sessão vencida e histórico semanal. */
export function FocusScreen({ data }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  /** Sessão vencida detectada ao carregar (abre o diálogo sozinha uma vez). */
  const [expiredId, setExpiredId] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** Horário digitado no diálogo de recuperação, por sessão (sobrevive a Esc e reabrir). */
  const [recoveryEnd, setRecoveryEnd] = useState<{ id: string; value: string } | null>(null);
  /** Para onde mover o foco depois da próxima renderização sem gravação em curso. */
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const pauseRef = useRef<HTMLButtonElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const historyRef = useRef<HTMLHeadingElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  /** Última sessão cuja passagem do alvo já foi anunciada. */
  const expiredAnnounced = useRef<string | null>(null);

  /** Última sessão vencida vista: o diálogo abre sozinho só uma vez por sessão. */
  const expiredSeen = useRef<string | null>(null);

  const apply = useCallback((next: Loaded) => {
    setLoaded(next);
    const open = next.open;
    const id = open !== undefined && needsExpiredConfirmation(open, nowUtc()) ? open.id : null;
    if (id === null) setRecoveryOpen(false);
    else if (id !== expiredSeen.current) setRecoveryOpen(true);
    expiredSeen.current = id;
    setExpiredId(id);
  }, []);

  const reload = useCallback(async () => {
    apply(await loadFocus(data));
  }, [data, apply]);

  useEffect(() => {
    let active = true;
    loadFocus(data)
      .then((next) => {
        if (active) apply(next);
      })
      .catch(() => {
        if (active) setLoadError('Não foi possível carregar o Foco. Tente abrir a aba de novo.');
      });
    // Voltar ao app (outra aba, aparelho bloqueado) recarrega o estado gravado.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') loadFocus(data).then((next) => active && apply(next), () => undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [data, apply]);

  const open = loaded?.open;
  const now = useNow(open?.status === 'active');
  /** Calculado a cada render: a sessão pode vencer com a tela aberta. */
  const expired =
    open !== undefined && (open.id === expiredId || needsExpiredConfirmation(open, new Date(now).toISOString()));
  const openId = open?.id;

  // Passou do alvo com a tela aberta: troca os botões e avisa uma vez, sem abrir o diálogo.
  useEffect(() => {
    if (!expired || openId === undefined || expiredAnnounced.current === openId) return;
    expiredAnnounced.current = openId;
    if (expiredSeen.current === openId) return; // detectada ao carregar: o diálogo já abriu
    expiredSeen.current = openId;
    setStatus(EXPIRED_NOTICE);
    // Se o botão focado (Pausar/Encerrar) sumiu, o foco não fica perdido no documento.
    if (document.activeElement === null || document.activeElement === document.body) chooseRef.current?.focus();
  }, [expired, openId]);

  useEffect(() => {
    if (focusTarget === null || busy) return;
    const target = { pause: pauseRef, resume: resumeRef, history: historyRef }[focusTarget].current;
    target?.focus();
    setFocusTarget(null);
  }, [focusTarget, busy, loaded]);

  // Virada do dia local com a tela aberta: recarrega a semana do histórico.
  const loadedDate = loaded?.date;
  useEffect(() => {
    if (loadedDate === undefined) return undefined;
    let active = true;
    const handle = setInterval(() => {
      if (today() !== loadedDate) {
        clearInterval(handle);
        loadFocus(data).then((next) => active && apply(next), () => undefined);
      }
    }, DAY_CHECK_MS);
    return () => {
      active = false;
      clearInterval(handle);
    };
  }, [loadedDate, data, apply]);

  if (!loaded) {
    return (
      <section aria-labelledby="foco-titulo">
        <h1 id="foco-titulo">Foco</h1>
        {loadError ? <p role="alert">{loadError}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  /** Executa uma gravação, recarrega e mostra o status; falha vira um aviso geral. */
  async function run(action: () => Promise<void>, done: string, failure: (error: unknown) => string): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      try {
        await action();
      } catch (error) {
        setActionError(failure(error));
        await reload().catch(() => undefined);
        return false;
      }
      try {
        await reload();
      } catch {
        setActionError(RELOAD_FAILED);
      }
      setStatus(done);
      return true;
    } finally {
      setBusy(false);
    }
  }

  const timerFailure = (verb: string) => () =>
    `Não foi possível ${verb} o cronômetro. A tela mostra agora o que está gravado; tente de novo.`;

  // ----- Planos -----
  const editing = editingId ? loaded.plans.find((p) => p.id === editingId) : undefined;

  async function savePlan(plan: NonNullable<ReturnType<typeof readPlan>['plan']>): Promise<boolean> {
    const id = editing?.id;
    const ok = await run(
      async () => {
        await data.focus.savePlan(id ? { ...plan, id } : plan, nowUtc());
      },
      id ? `Plano ${plan.name} atualizado.` : `Plano ${plan.name} criado.`,
      () => 'Não foi possível salvar o plano. Tente de novo.',
    );
    if (ok && id) setEditingId(null);
    return ok;
  }

  async function archive(plan: FocusPlan): Promise<void> {
    await run(
      () => data.focus.archivePlan(plan.id, nowUtc()),
      `Plano ${plan.name} arquivado. O histórico continua guardado.`,
      () => 'Não foi possível arquivar o plano. Tente de novo.',
    );
    if (editingId === plan.id) setEditingId(null);
  }

  async function start(plan: FocusPlan): Promise<void> {
    if (busy || loaded?.open) return;
    await run(
      async () => {
        await data.focus.start(plan.id, nowUtc(), deviceTimeZone());
      },
      `Cronômetro de ${plan.name} iniciado.`,
      (error) =>
        error instanceof Error && /cronômetro/i.test(error.message)
          ? 'Já existe um cronômetro de foco aberto (talvez em outra aba). A tela foi atualizada com ele.'
          : 'Não foi possível iniciar o cronômetro. Tente de novo.',
    );
  }

  // ----- Cronômetro -----
  async function pause(session: FocusSession): Promise<void> {
    const ok = await run(() => data.focus.pause(session.id, nowUtc()).then(() => undefined), 'Cronômetro pausado.', timerFailure('pausar'));
    if (ok) setFocusTarget('resume');
  }

  async function resume(session: FocusSession): Promise<void> {
    const ok = await run(() => data.focus.resume(session.id, nowUtc()).then(() => undefined), 'Cronômetro retomado.', timerFailure('retomar'));
    if (ok) setFocusTarget('pause');
  }

  async function finish(session: FocusSession): Promise<void> {
    let saved: FocusSession | undefined;
    const ok = await run(
      async () => {
        saved = await data.focus.finish(session.id, nowUtc());
      },
      '',
      timerFailure('encerrar'),
    );
    if (ok && saved) setStatus(`Sessão de ${saved.activityNameSnapshot} registrada: ${minutes(saved.validSeconds ?? 0)} min.`);
  }

  async function resolve(session: FocusSession, choice: ExpiredChoice): Promise<void> {
    setBusy(true);
    setRecoveryError(null);
    try {
      let saved: FocusSession;
      try {
        saved = await data.focus.resolveExpired(session.id, choice, nowUtc());
      } catch {
        setRecoveryError('Não foi possível registrar a escolha. A sessão continua aberta; tente de novo.');
        await reload().catch(() => undefined);
        return;
      }
      setRecoveryOpen(false);
      setRecoveryEnd(null);
      try {
        await reload();
      } catch {
        setActionError(RELOAD_FAILED);
      }
      setStatus(
        saved.status === 'discarded'
          ? `Sessão de ${saved.activityNameSnapshot} descartada.`
          : `Sessão de ${saved.activityNameSnapshot} registrada: ${minutes(saved.validSeconds ?? 0)} min.`,
      );
    } finally {
      setBusy(false);
    }
  }

  // ----- Histórico -----
  async function deleteSession(session: FocusSession): Promise<void> {
    const ok = await run(
      () => data.focus.deleteSession(session.id, nowUtc()),
      `Sessão de ${session.activityNameSnapshot} excluída.`,
      () => 'Não foi possível excluir a sessão. Tente de novo.',
    );
    if (ok) {
      setConfirmDelete(null);
      setFocusTarget('history');
    }
  }

  const planName = (planId: string): string => loaded.allPlans.find((p) => p.id === planId)?.name ?? 'Atividade';
  const isArchived = (planId: string): boolean => loaded.allPlans.find((p) => p.id === planId)?.archivedAt !== undefined;
  const elapsed = open ? validSeconds(open, new Date(now).toISOString()) : 0;

  return (
    <section aria-labelledby="foco-titulo" class="focus">
      <h1 id="foco-titulo">Foco</h1>

      <p role="status" class="muted">
        {status}
      </p>
      {actionError && (
        <p role="alert" class="notice">
          {actionError}
        </p>
      )}

      {open && (
        <section aria-labelledby="foco-cronometro" class="focus__block focus__timer card">
          <h2 id="foco-cronometro" class="section-title">
            Cronômetro
          </h2>
          <p class="focus__activity">{open.activityNameSnapshot}</p>
          <p class="focus__elapsed">
            <span class="visually-hidden">Tempo válido de {open.activityNameSnapshot}: </span>
            <span role="timer" aria-live="off">
              {formatElapsed(elapsed)}
            </span>
          </p>
          <p class="card__detail">
            Início às {clock(open.startedAtUtc, open.timeZoneId)} · alvo de {minutes(open.targetDurationSecondsSnapshot)} min
            {open.timeZoneId === deviceTimeZone() ? '' : ` (fuso ${open.timeZoneId})`}
            {open.status === 'paused' ? ' · pausado' : ''}
          </p>
          <div class="card__actions">
            {expired ? (
              <button ref={chooseRef} type="button" class="btn btn--primary" disabled={busy} onClick={() => setRecoveryOpen(true)}>
                Escolher como registrar
              </button>
            ) : (
              <>
                {open.status === 'active' ? (
                  <button ref={pauseRef} type="button" class="btn" disabled={busy} onClick={() => void pause(open)}>
                    Pausar
                  </button>
                ) : (
                  <button ref={resumeRef} type="button" class="btn" disabled={busy} onClick={() => void resume(open)}>
                    Retomar
                  </button>
                )}
                <button type="button" class="btn btn--primary" disabled={busy} onClick={() => void finish(open)}>
                  Encerrar
                </button>
              </>
            )}
          </div>
        </section>
      )}

      <section aria-labelledby="foco-planos" class="focus__block">
        <h2 id="foco-planos" class="section-title">
          Planos de foco
        </h2>
        {loaded.plans.length === 0 ? (
          <p class="muted">Nenhum plano por aqui ainda. Quando quiser, crie um no formulário abaixo.</p>
        ) : (
          <ul class="focus__list">
            {loaded.plans.map((plan) => (
              <li key={plan.id} class="card focus__plan">
                <p class="card__title">{plan.name}</p>
                <p class="card__detail">
                  {minutes(plan.targetDurationSeconds)} min por sessão · {daysText(plan.weekdays)}
                  {plan.weeklyTargetSeconds === undefined ? '' : ` · meta de ${minutes(plan.weeklyTargetSeconds)} min por semana`}
                </p>
                <div class="card__actions">
                  <button
                    type="button"
                    class="btn btn--primary"
                    disabled={busy || open !== undefined}
                    aria-label={`Iniciar ${plan.name}`}
                    onClick={() => void start(plan)}
                  >
                    Iniciar
                  </button>
                  <button type="button" class="btn" disabled={busy} aria-label={`Editar ${plan.name}`} onClick={() => setEditingId(plan.id)}>
                    Editar
                  </button>
                  <button type="button" class="btn" disabled={busy} aria-label={`Arquivar ${plan.name}`} onClick={() => void archive(plan)}>
                    Arquivar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {open !== undefined && loaded.plans.length > 0 && (
          <p class="field__hint">Um cronômetro por vez: encerre o atual para iniciar outra atividade.</p>
        )}
      </section>

      <PlanEditor
        key={editing?.id ?? 'novo'}
        busy={busy}
        onSave={savePlan}
        onCancel={() => setEditingId(null)}
        {...(editing ? { editing } : {})}
      />

      <section aria-labelledby="foco-historico" class="focus__block">
        <h2 id="foco-historico" class="section-title" ref={historyRef} tabIndex={-1}>
          Histórico da semana
        </h2>
        {loaded.summary.length === 0 ? (
          <p class="muted">Os totais da semana aparecem aqui depois da primeira sessão.</p>
        ) : (
          <ul class="focus__summary" aria-label="Total por atividade nesta semana">
            {loaded.summary.map((row) => (
              <li key={row.planId}>
                <span class="focus__summary-name">
                  {planName(row.planId)}
                  {isArchived(row.planId) ? ' (arquivado)' : ''}
                  <span class="visually-hidden">:</span>
                </span>{' '}
                <span class="focus__summary-total">
                  {minutes(row.validSeconds)} min
                  {row.weeklyTargetSeconds === undefined ? ' · sem meta semanal' : ` de ${minutes(row.weeklyTargetSeconds)} min`}
                </span>
              </li>
            ))}
          </ul>
        )}

        {loaded.sessions.length > 0 && (
          <>
            <h3 class="focus__subtitle">Sessões da semana</h3>
            <ul class="focus__sessions">
              {loaded.sessions.map((session) => {
                const when = `${shortDate(session.localDate)} às ${clock(session.startedAtUtc, session.timeZoneId)}`;
                return (
                  <li key={session.id} class="focus__session">
                    <div class="focus__session-row">
                      <span>
                        <strong>{session.activityNameSnapshot}</strong> · {when} · {minutes(session.validSeconds ?? 0)} min
                      </span>
                      <button
                        type="button"
                        class="btn"
                        disabled={busy}
                        aria-label={`Excluir sessão de ${session.activityNameSnapshot}, ${when}`}
                        onClick={() => setConfirmDelete(session.id)}
                      >
                        Excluir
                      </button>
                    </div>
                    {confirmDelete === session.id && (
                      <SettingsConfirm
                        id={`foco-excluir-${session.id}`}
                        title="Excluir sessão"
                        message={`A sessão de ${session.activityNameSnapshot} (${when}, ${minutes(session.validSeconds ?? 0)} min) sai do histórico, e o XP que ela rendeu é estornado.`}
                        confirmLabel="Excluir"
                        busy={busy}
                        onConfirm={() => void deleteSession(session)}
                        onCancel={() => setConfirmDelete(null)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {open && expired && recoveryOpen && (
        <FocusRecovery
          session={open}
          busy={busy}
          error={recoveryError}
          {...(recoveryEnd?.id === open.id ? { endValue: recoveryEnd.value } : {})}
          onEndValueChange={(value) => setRecoveryEnd({ id: open.id, value })}
          onResolve={(choice) => void resolve(open, choice)}
          onDismiss={() => setRecoveryOpen(false)}
        />
      )}
    </section>
  );
}
