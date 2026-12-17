import { useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import { startRestTimer as createRestTimer } from '../../domain/training/sets';
import type {
  ExerciseDefinition,
  RestTimer as RestTimerData,
  SetLog,
  TrackingMode,
  TrainingOccurrence,
  TrainingPlan,
  WorkoutSession,
} from '../../domain/training/types';
import type { LocalDate } from '../../domain/types';
import { PlanBuilder } from '../components/plan-builder';
import { RestTimer } from '../components/rest-timer';
import { SetLogger, type SetEntry } from '../components/set-logger';
import { TrainingConfirm } from '../components/training-confirm';
import { TrainingWizard } from '../components/training-wizard';
import type { ScreenProps } from '../tabs';
import './training.css';

/** Séries por exercício lidas do histórico: cobre a sessão atual e a anterior (progressão). */
const HISTORY_LIMIT = 50;

interface Loaded {
  today: LocalDate;
  exercises: ExerciseDefinition[];
  plan?: TrainingPlan;
  occurrence: TrainingOccurrence | null;
  session?: WorkoutSession;
  timer?: RestTimerData;
  history: Record<string, SetLog[]>;
}

async function loadTraining(data: DataLayer): Promise<Loaded> {
  const { training } = data;
  await training.ensureCatalog();
  const today = utcToLocalDate(new Date().toISOString(), deviceTimeZone());
  const [exercises, plan, occurrence] = await Promise.all([
    training.listExercises(),
    training.getActivePlan(),
    training.nextOccurrence(today),
  ]);
  const loaded: Loaded = { today, exercises, occurrence, history: {} };
  if (plan) loaded.plan = plan;
  if (!occurrence) return loaded;

  const session = await training.getInProgressSession(occurrence.occurrenceKey);
  if (!session) return loaded;
  loaded.session = session;
  const timer = await training.getRunningRestTimerFor(session.id);
  if (timer) loaded.timer = timer;
  const day = plan?.days.find((d) => d.id === session.dayId);
  for (const { exerciseId } of day?.exercises ?? []) {
    loaded.history[exerciseId] ??= await training.historyFor(exerciseId, HISTORY_LIMIT);
  }
  return loaded;
}

const TRACKING_LABEL: Record<TrackingMode, string> = {
  weight_reps: 'Carga e repetições',
  bodyweight_reps: 'Peso do corpo e repetições',
  duration_seconds: 'Duração (segundos)',
};

const DATE_FMT = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function formatWhen(date: LocalDate, today: LocalDate): string {
  return date === today ? 'Hoje' : DATE_FMT.format(new Date(`${date}T12:00:00.000Z`));
}

type Pending = 'complete' | 'skip' | 'discard';

const CONFIRM_TEXT: Record<Pending, { title: string; message: string; confirmLabel: string }> = {
  complete: {
    title: 'Concluir treino?',
    message: 'A sessão será fechada como concluída e a fila passa para o próximo dia da divisão.',
    confirmLabel: 'Confirmar conclusão',
  },
  skip: {
    title: 'Pular treino?',
    message: 'Este dia fica registrado como pulado e a fila passa para o próximo dia da divisão.',
    confirmLabel: 'Confirmar pulo',
  },
  discard: {
    title: 'Descartar sessão?',
    message: 'A sessão em andamento será descartada. O treino continua pendente e a fila não avança.',
    confirmLabel: 'Confirmar descarte',
  },
};

/** Formulário de exercício próprio. */
function ExerciseForm({ onSave, onCancel, busy }: { onSave: (e: ExerciseDefinition) => void; onCancel: () => void; busy: boolean }) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [mode, setMode] = useState<TrackingMode>('weight_reps');
  const [error, setError] = useState<string | null>(null);

  function submit(event: Event): void {
    event.preventDefault();
    if (name.trim() === '') return setError('Dê um nome ao exercício.');
    setError(null);
    const exercise: ExerciseDefinition = {
      id: `proprio-${crypto.randomUUID()}`,
      name: name.trim(),
      instructions: '',
      primaryGroup: group.trim(),
      equipment: '',
      trackingMode: mode,
      builtIn: false,
    };
    if (mode === 'weight_reps') exercise.loadIncrementGrams = 1000;
    onSave(exercise);
  }

  return (
    <form class="card training__form" onSubmit={submit} aria-labelledby="exercicio-form-titulo">
      <h3 id="exercicio-form-titulo">Novo exercício</h3>
      <label class="field" for="exercicio-nome">
        <span>Nome do exercício</span>
        <input id="exercicio-nome" type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <label class="field" for="exercicio-grupo">
        <span>Grupo muscular (opcional)</span>
        <input id="exercicio-grupo" type="text" value={group} onInput={(e) => setGroup(e.currentTarget.value)} />
      </label>
      <label class="field" for="exercicio-tipo">
        <span>Tipo de registro</span>
        <select id="exercicio-tipo" value={mode} onChange={(e) => setMode(e.currentTarget.value as TrackingMode)}>
          {(Object.keys(TRACKING_LABEL) as TrackingMode[]).map((m) => (
            <option key={m} value={m}>
              {TRACKING_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
      <div class="card__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar exercício
        </button>
        <button type="button" class="btn" onClick={() => onCancel()}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Tela de Treino (H5): próxima sessão da fila, registro de séries, descanso e catálogo. */
export function TrainingScreen({ data }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [building, setBuilding] = useState(false);
  const [creatingExercise, setCreatingExercise] = useState(false);
  /** Trava síncrona contra duplo toque (o estado `busy` só vale no próximo render). */
  const lock = useRef(false);
  const mounted = useRef(true);
  /** Depois do assistente, o foco vai para a próxima sessão (o botão tocado sai da tela). */
  const nextTitleRef = useRef<HTMLHeadingElement>(null);

  async function reload(): Promise<void> {
    const next = await loadTraining(data);
    if (mounted.current) setLoaded(next);
  }

  useEffect(() => {
    mounted.current = true;
    loadTraining(data)
      .then((next) => {
        if (mounted.current) setLoaded(next);
      })
      .catch(() => {
        if (mounted.current) setError('Não foi possível carregar o treino. Tente abrir a aba de novo.');
      });
    return () => {
      mounted.current = false;
    };
  }, [data]);

  /** Executa uma gravação com trava contra toque duplo; devolve se deu certo. */
  async function act(action: () => Promise<unknown>, failure = 'Não foi possível salvar. Tente de novo.'): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
      return true;
    } catch {
      if (mounted.current) setError(failure);
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!loaded) {
    return (
      <section aria-labelledby="treino-titulo">
        <h1 id="treino-titulo">Treino</h1>
        {error ? <p role="alert">{error}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  const { today, exercises, plan, occurrence, session, timer, history } = loaded;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const visibleExercises = exercises.filter((e) => e.archivedAt === undefined);
  const sessionDay = session ? plan?.days.find((d) => d.id === session.dayId) : undefined;

  function startSession(): void {
    if (!occurrence) return;
    void act(() => data.training.startSession(occurrence, new Date().toISOString()));
  }

  async function confirmPending(): Promise<void> {
    if (!pending || !occurrence) return;
    const nowUtc = new Date().toISOString();
    const action =
      pending === 'discard'
        ? () => (session ? data.training.discardSession(session.id, nowUtc) : Promise.resolve())
        : () => data.training.closeOccurrence(occurrence.occurrenceKey, pending === 'complete' ? 'completed' : 'skipped', nowUtc);
    if (await act(action)) setPending(null);
  }

  function logSet(exercise: ExerciseDefinition, restSeconds: number | undefined, entry: SetEntry): Promise<boolean> {
    if (!session) return Promise.resolve(false);
    const doneCount = (history[exercise.id] ?? []).filter(
      (s) => s.sessionId === session.id && s.exerciseId === exercise.id,
    ).length;
    return act(async () => {
      const nowUtc = new Date().toISOString();
      await data.training.addSet({
        ...entry,
        sessionId: session.id,
        exerciseId: exercise.id,
        exerciseNameSnapshot: exercise.name,
        trackingModeSnapshot: exercise.trackingMode,
        setIndex: doneCount + 1,
        loggedAtUtc: nowUtc,
      });
      if (restSeconds !== undefined && restSeconds > 0) {
        await data.training.startRestTimer(session.id, createRestTimer(nowUtc, restSeconds));
      }
    }, 'Não foi possível registrar a série. Confira os valores e tente de novo.');
  }

  async function savePlan(newPlan: TrainingPlan): Promise<void> {
    if (await act(() => data.training.savePlan(newPlan))) setBuilding(false);
  }

  async function onWizardCreated(): Promise<void> {
    try {
      await reload();
      nextTitleRef.current?.focus();
    } catch {
      if (mounted.current) setError('O treino foi criado, mas não foi possível atualizar a tela. Abra a aba de novo.');
    }
  }

  async function saveExercise(exercise: ExerciseDefinition): Promise<void> {
    if (await act(() => data.training.saveExercise(exercise))) setCreatingExercise(false);
  }

  return (
    <section aria-labelledby="treino-titulo" class="training">
      <h1 id="treino-titulo">Treino</h1>
      {plan && <p class="muted">Divisão ativa: {plan.name}</p>}

      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}

      {!plan && !building && (
        <TrainingWizard data={data} onCreated={() => void onWizardCreated()} onManual={() => setBuilding(true)} />
      )}

      <section aria-labelledby="proxima-titulo" class="card card--training training__next">
        <h2 id="proxima-titulo" tabIndex={-1} ref={nextTitleRef}>
          Próxima sessão
        </h2>
        {occurrence ? (
          <>
            <div class="card__head">
              <span class="tag">{session ? 'Em andamento' : 'Pendente'}</span>
              <span class="card__when">{formatWhen(occurrence.localDate, today)}</span>
            </div>
            <p class="card__title">{occurrence.dayLabel}</p>
            <div class="card__actions">
              {!session && (
                <button type="button" class="btn btn--primary" disabled={busy} onClick={startSession}>
                  Iniciar treino
                </button>
              )}
              <button type="button" class="btn" disabled={busy} onClick={() => setPending('skip')}>
                Pular treino
              </button>
            </div>
          </>
        ) : (
          <p class="muted">Nenhuma divisão ativa. Monte uma divisão para ver a próxima sessão.</p>
        )}
      </section>

      {session && (
        <section aria-labelledby="sessao-titulo" class="training__session">
          <h2 id="sessao-titulo">Sessão: {session.dayLabelSnapshot}</h2>
          {timer && <RestTimer timer={timer} />}
          {(sessionDay?.exercises ?? []).map((planExercise, i) => {
            const exercise = byId.get(planExercise.exerciseId);
            if (!exercise) return null;
            return (
              <SetLogger
                key={`${session.id}-${i}`}
                exercise={exercise}
                planExercise={planExercise}
                history={history[exercise.id] ?? []}
                sessionId={session.id}
                busy={busy}
                onLog={(entry) => logSet(exercise, planExercise.restSeconds, entry)}
              />
            );
          })}
          <div class="card__actions">
            <button type="button" class="btn btn--primary" disabled={busy} onClick={() => setPending('complete')}>
              Concluir treino
            </button>
            <button type="button" class="btn" disabled={busy} onClick={() => setPending('discard')}>
              Descartar sessão
            </button>
          </div>
        </section>
      )}

      <section aria-labelledby="divisao-titulo" class="training__block">
        <h2 id="divisao-titulo">Divisão</h2>
        {plan && (
          <ol class="training__days">
            {plan.days.map((d) => (
              <li key={d.id}>
                {d.label} · {d.exercises.length} {d.exercises.length === 1 ? 'exercício' : 'exercícios'}
              </li>
            ))}
          </ol>
        )}
        {building ? (
          <PlanBuilder
            exercises={visibleExercises}
            busy={busy}
            onSave={(p) => void savePlan(p)}
            onCancel={() => setBuilding(false)}
          />
        ) : (
          <button type="button" class="btn" onClick={() => setBuilding(true)}>
            Montar divisão
          </button>
        )}
      </section>

      <section aria-labelledby="catalogo-titulo" class="training__block">
        <h2 id="catalogo-titulo">Exercícios</h2>
        {creatingExercise ? (
          <ExerciseForm busy={busy} onSave={(e) => void saveExercise(e)} onCancel={() => setCreatingExercise(false)} />
        ) : (
          <button type="button" class="btn" onClick={() => setCreatingExercise(true)}>
            Novo exercício
          </button>
        )}
        <ul class="training__catalog" aria-labelledby="catalogo-titulo">
          {visibleExercises.map((e) => (
            <li key={e.id}>
              <span class="training__catalog-name">{e.name}</span>
              <span class="muted">
                {' '}
                · {TRACKING_LABEL[e.trackingMode]}
                {!e.builtIn && ' · próprio'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {pending && (
        <TrainingConfirm
          {...CONFIRM_TEXT[pending]}
          busy={busy}
          onConfirm={() => void confirmPending()}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}
