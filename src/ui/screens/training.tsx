import { useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { WeightCondition } from '../../domain/energy';
import { DEFAULT_WEIGH_IN_PROMPT, shouldAskWeighIn } from '../../domain/post-workout';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import {
  addRest,
  pauseRest,
  restartRest,
  resumeRest,
  startRest,
  type RestClock,
} from '../../domain/training/rest';
import { carryoverTargets, exerciseProgress, type ExerciseProgress } from '../../domain/training/session-progress';
import type {
  ExerciseDefinition,
  PlanExercise,
  RestTimer as RestTimerData,
  SetLog,
  TrackingMode,
  TrainingCarryover,
  TrainingDay,
  TrainingOccurrence,
  TrainingPlan,
  WorkoutSession,
} from '../../domain/training/types';
import type { LocalDate } from '../../domain/types';
import { CarryoverPanel } from '../components/carryover-panel';
import { MealAdjust } from '../components/meal-adjust';
import { PlanBuilder } from '../components/plan-builder';
import { PostWorkout } from '../components/post-workout';
import { RestTimer, type RestTimerControls } from '../components/rest-timer';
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
  /** Relógio do descanso em andamento (H20); sem ele, um timer antigo só é mostrado. */
  clock?: RestClock;
  /** Extras deste ciclo no treino da sessão (H20). */
  extras: TrainingCarryover[];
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
  const loaded: Loaded = { today, exercises, occurrence, extras: [], history: {} };
  if (plan) loaded.plan = plan;
  if (!occurrence) return loaded;

  const session = await training.getInProgressSession(occurrence.occurrenceKey);
  if (!session) return loaded;
  loaded.session = session;
  const [timer, clock, extras] = await Promise.all([
    training.getRunningRestTimerFor(session.id),
    training.getRunningRestClock(session.id),
    training.extrasFor(occurrence),
  ]);
  if (timer) loaded.timer = timer;
  if (clock) loaded.clock = clock;
  loaded.extras = extras;
  const day = plan?.days.find((d) => d.id === session.dayId);
  for (const { exerciseId } of [...(day?.exercises ?? []), ...extras]) {
    loaded.history[exerciseId] ??= await training.historyFor(exerciseId, HISTORY_LIMIT);
  }
  return loaded;
}

/** Timer antigo (só início e fim) como relógio, para ser mostrado sem controles. */
function clockOfTimer(timer: RestTimerData): RestClock {
  const seconds = Math.max(0, Math.round((Date.parse(timer.endsAtUtc) - Date.parse(timer.startedAtUtc)) / 1000));
  return startRest(timer.startedAtUtc, seconds);
}

/** "Iniciar treino A"; um rótulo que já diz "Treino B" vira "Iniciar Treino B". */
function startLabel(dayLabel: string): string {
  return /^treino\b/i.test(dayLabel) ? `Iniciar ${dayLabel}` : `Iniciar treino ${dayLabel}`;
}

/** Exercício da sessão: do plano do dia ou extra deste ciclo. */
interface SessionItem {
  planExercise: PlanExercise;
  progress: ExerciseProgress;
}

/** Pergunta "Você não fez: …" depois de concluir (H20). */
interface CarryoverPrompt {
  sessionId: string;
  missing: Array<{ exercise: PlanExercise; name: string }>;
  targets: TrainingDay[];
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

/** "Você se pesou hoje?" só quando o Balanço está ligado e o ajuste pede (H24). */
async function askWeighInNow(data: DataLayer, today: LocalDate): Promise<boolean> {
  const [energyEnabled, profile] = await Promise.all([data.energy.isEnabled(), data.profile.get()]);
  const prompt = profile?.weighInPrompt ?? DEFAULT_WEIGH_IN_PROMPT;
  // O histórico de peso só é lido (e decifrado) quando a regra precisa da última pesagem.
  const weights = energyEnabled && prompt === 'weekly' ? await data.energy.listWeights() : [];
  const lastWeighInDate = weights.map((w) => w.localDate).sort().at(-1);
  return shouldAskWeighIn({ prompt, energyEnabled, lastWeighInDate, today });
}

interface TrainingScreenProps extends ScreenProps {
  /** H24: depois de concluir, a região "Fim do treino" (água e pesagem). Sem ela, a tela fica como antes. */
  postWorkout?: boolean;
}

/** Tela de Treino (H5): próxima sessão da fila, registro de séries, descanso e catálogo. */
export function TrainingScreen({ data, postWorkout = false }: TrainingScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [building, setBuilding] = useState(false);
  const [creatingExercise, setCreatingExercise] = useState(false);
  const [carryover, setCarryover] = useState<CarryoverPrompt | null>(null);
  /** Região "Fim do treino" aberta (H24), com a decisão de perguntar a pesagem. */
  const [finish, setFinish] = useState<{ askWeighIn: boolean } | null>(null);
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

  const { today, exercises, plan, occurrence, session, timer, clock, extras, history } = loaded;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const visibleExercises = exercises.filter((e) => e.archivedAt === undefined);
  const sessionDay = session ? plan?.days.find((d) => d.id === session.dayId) : undefined;
  const sessionSets = session
    ? Object.values(history)
        .flat()
        .filter((s) => s.sessionId === session.id)
    : [];
  const dayExercises = sessionDay?.exercises ?? [];
  const progress = exerciseProgress(dayExercises, extras, sessionSets);
  const sessionItems: SessionItem[] = [...dayExercises, ...extras.map((c) => c.planned)].flatMap((planExercise, i) => {
    const item = progress[i];
    return item ? [{ planExercise, progress: item }] : [];
  });

  function startSession(): void {
    if (!occurrence) return;
    setCarryover(null);
    setFinish(null);
    void act(() => data.training.startSession(occurrence, new Date().toISOString()));
  }

  /** Exercícios sem nenhuma série de trabalho e os treinos deste ciclo que podem recebê-los. */
  function carryoverPromptFor(current: WorkoutSession): CarryoverPrompt | null {
    const fromDayIndex = plan?.days.findIndex((d) => d.id === current.dayId) ?? -1;
    const missing = sessionItems.flatMap(({ planExercise, progress: p }) =>
      p.started ? [] : [{ exercise: planExercise, name: byId.get(p.exerciseId)?.name ?? p.exerciseId }],
    );
    if (missing.length === 0 || !plan) return null;
    return { sessionId: current.id, missing, targets: carryoverTargets(plan, fromDayIndex) };
  }

  async function confirmPending(): Promise<void> {
    if (!pending || !occurrence) return;
    const nowUtc = new Date().toISOString();
    const prompt = pending === 'complete' && session ? carryoverPromptFor(session) : null;
    const action =
      pending === 'discard'
        ? () => (session ? data.training.discardSession(session.id, nowUtc) : Promise.resolve())
        : async () => {
            // O descanso da última série termina aqui (o real vai para ela).
            if (session) await data.training.finishRest(session.id, nowUtc);
            await data.training.closeOccurrence(occurrence.occurrenceKey, pending === 'complete' ? 'completed' : 'skipped', nowUtc);
          };
    const completing = pending === 'complete';
    if (await act(action)) {
      setPending(null);
      setCarryover(prompt);
      // Com faltantes, o painel "Você não fez…" leva o foco para o próprio título.
      if (!prompt) nextTitleRef.current?.focus();
      // A região "Fim do treino" leva o foco para o próprio título ao aparecer.
      if (completing && postWorkout) await openFinish();
    }
  }

  async function openFinish(): Promise<void> {
    let askWeighIn = false;
    try {
      askWeighIn = await askWeighInNow(data, utcToLocalDate(new Date().toISOString(), deviceTimeZone()));
    } catch {
      // Sem conseguir ler o perfil, pergunta só a água.
    }
    if (mounted.current) setFinish({ askWeighIn });
  }

  /** Grava sem a trava das séries: a região já fechou a pergunta (toque único). */
  async function saveFinish(action: () => Promise<unknown>, failure: string): Promise<void> {
    try {
      await action();
    } catch {
      if (mounted.current) setError(failure);
    }
  }

  function finishWater(amountMl: number): void {
    void saveFinish(
      () =>
        data.water.addLog({
          amountMl,
          occurredAtUtc: new Date().toISOString(),
          timeZoneId: deviceTimeZone(),
          source: 'manual',
        }),
      'Não foi possível somar a água do treino. Registre de novo na tela de Água.',
    );
  }

  function finishWeighIn(weightGrams: number, condition: WeightCondition): void {
    void saveFinish(
      () => data.energy.addWeight(weightGrams, new Date().toISOString(), deviceTimeZone(), condition),
      'Não foi possível salvar a pesagem. Registre de novo na tela de Balanço.',
    );
  }

  /** A região sai da tela: o foco vai para a próxima sessão (antes de a região sumir). */
  function closeFinish(): void {
    nextTitleRef.current?.focus();
    setFinish(null);
  }

  async function saveCarryover(choices: ReadonlyArray<{ exercise: PlanExercise; toDayId: string }>): Promise<void> {
    if (!carryover) return;
    if (choices.length === 0) {
      closeCarryover();
      return;
    }
    const { sessionId } = carryover;
    const saved = await act(
      () => data.training.saveCarryovers(sessionId, choices, new Date().toISOString()),
      'Não foi possível passar os exercícios. Tente de novo.',
    );
    if (saved) closeCarryover();
  }

  /** O painel sai da tela: o foco vai para a próxima sessão (antes de o painel sumir). */
  function closeCarryover(): void {
    nextTitleRef.current?.focus();
    setCarryover(null);
  }

  /**
   * Registra a série, encerra o descanso anterior (o real vai para a série que o
   * originou) e só então abre o novo, com o padrão da sessão ou o planejado. A 1ª
   * série da sessão fixa o padrão (que "Reiniciar" com outro valor muda).
   */
  function logSet(exercise: ExerciseDefinition, plannedRest: number | undefined, entry: SetEntry): Promise<boolean> {
    if (!session) return Promise.resolve(false);
    const doneCount = sessionSets.filter((s) => s.exerciseId === exercise.id).length;
    const sessionDefault = session.sessionRestSeconds;
    const restSeconds = sessionDefault ?? plannedRest;
    return act(async () => {
      const nowUtc = new Date().toISOString();
      const set = await data.training.addSet({
        ...entry,
        sessionId: session.id,
        exerciseId: exercise.id,
        exerciseNameSnapshot: exercise.name,
        trackingModeSnapshot: exercise.trackingMode,
        setIndex: doneCount + 1,
        loggedAtUtc: nowUtc,
      });
      await data.training.finishRest(session.id, nowUtc);
      if (restSeconds !== undefined && Number.isInteger(restSeconds) && restSeconds > 0) {
        await data.training.startRestAfterSet(session.id, set.id, startRest(nowUtc, restSeconds), sessionDefault === undefined);
      }
    }, 'Não foi possível registrar a série. Confira os valores e tente de novo.');
  }

  /** Série que abriu o descanso em andamento: a última registrada na sessão. */
  const lastSet = [...sessionSets].sort((a, b) => Date.parse(b.loggedAtUtc) - Date.parse(a.loggedAtUtc))[0];

  const restControls: RestTimerControls | undefined =
    session && clock
      ? {
          onPause: () => void act(() => data.training.updateRunningRest(session.id, pauseRest(clock, new Date().toISOString()))),
          onResume: () => void act(() => data.training.updateRunningRest(session.id, resumeRest(clock, new Date().toISOString()))),
          onAdd: () => void act(() => data.training.updateRunningRest(session.id, addRest(clock))),
          onRestart: (seconds) =>
            void act(() => {
              const restarted = restartRest(clock, new Date().toISOString(), seconds);
              // O valor escolhido vira o padrão da sessão; o descanso continua ligado à mesma série.
              return lastSet
                ? data.training.startRestAfterSet(session.id, lastSet.id, restarted, true)
                : data.training.updateRunningRest(session.id, restarted);
            }),
        }
      : undefined;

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
                  {startLabel(occurrence.dayLabel)}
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

      {carryover && (
        <CarryoverPanel
          missing={carryover.missing}
          targets={carryover.targets}
          onSave={(choices) => void saveCarryover(choices)}
        />
      )}

      {finish && (
        <PostWorkout
          askWeighIn={finish.askWeighIn}
          autoFocus={!carryover}
          onWater={finishWater}
          onWeighIn={finishWeighIn}
          onDone={closeFinish}
        />
      )}

      {session && (
        <section aria-labelledby="sessao-titulo" class="training__session">
          <h2 id="sessao-titulo">Sessão: {session.dayLabelSnapshot}</h2>
          {clock ? (
            <RestTimer clock={clock} firstOfSession={sessionSets.length <= 1} {...(restControls ? { controls: restControls } : {})} />
          ) : (
            timer && <RestTimer clock={clockOfTimer(timer)} />
          )}
          {/* Só aparece com refeição do horário (H23); sem horários, a sessão fica como antes. */}
          <MealAdjust key={session.id} data={data} sessionId={session.id} />
          {sessionItems.map(({ planExercise, progress: p }, i) => {
            const exercise = byId.get(planExercise.exerciseId);
            if (!exercise) return null;
            return (
              <SetLogger
                key={`${session.id}-${p.extra ? 'extra' : 'plano'}-${i}`}
                exercise={exercise}
                planExercise={planExercise}
                history={history[exercise.id] ?? []}
                sessionId={session.id}
                busy={busy}
                done={p.plannedSets > 0 && p.doneSets >= p.plannedSets}
                extra={p.extra}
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
