import { useEffect, useRef, useState } from 'preact/hooks';
import {
  LOWER_BODY,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  UPPER_BODY,
  muscleGroupOf,
  type MuscleGroup,
} from '../../domain/training/muscle-groups';
import type { ExerciseDefinition, PlanExercise, TrainingPlan } from '../../domain/training/types';
import {
  DEFAULT_PRESCRIPTION,
  MAX_TIMES_PER_WEEK,
  MIN_TIMES_PER_WEEK,
  PRESCRIPTION_LIMITS,
  SPLIT_SIZES,
  buildPlanFromWizard,
  prescriptionError,
  splitLabels,
  suggestExercises,
  validateWizard,
  type SplitSize,
  type WizardInput,
} from '../../domain/training/wizard';
import type { Weekday } from '../../domain/types';
import type { ScreenProps } from '../tabs';
import { ExercisePicker } from './exercise-picker';
import '../screens/health.css';
import '../screens/nutrition.css';
import '../screens/training.css';

interface TrainingWizardProps extends ScreenProps {
  onCreated: (plan: TrainingPlan) => void;
  /** Sair do assistente para a montagem manual ("Montar divisão"), que continua existindo. */
  onManual?: () => void;
}

/** Segunda primeiro, como nos calendários do Brasil. */
const WEEKDAYS: ReadonlyArray<{ value: Weekday; label: string }> = [
  { value: 1, label: 'Segunda' },
  { value: 2, label: 'Terça' },
  { value: 3, label: 'Quarta' },
  { value: 4, label: 'Quinta' },
  { value: 5, label: 'Sexta' },
  { value: 6, label: 'Sábado' },
  { value: 0, label: 'Domingo' },
];

const TIMES_OPTIONS = Array.from({ length: MAX_TIMES_PER_WEEK - MIN_TIMES_PER_WEEK + 1 }, (_, i) => MIN_TIMES_PER_WEEK + i);
const DEFAULT_TIMES = 3;

/** Grupos dos atalhos, fora o Abdômen (que fica à parte). */
const SHORTCUTS: ReadonlyArray<{ label: string; groups: readonly MuscleGroup[] }> = [
  { label: 'Superiores', groups: UPPER_BODY },
  { label: 'Inferiores', groups: LOWER_BODY },
];

/** Prescrição editável (texto dos campos) de um exercício escolhido. */
interface DraftExercise {
  exerciseId: string;
  sets: string;
  reps: string;
  rest: string;
}

interface DraftWorkout {
  label: string;
  groups: MuscleGroup[];
  exercises: DraftExercise[];
}

type Step =
  | { kind: 'schedule' }
  | { kind: 'split' }
  | { kind: 'groups'; index: number }
  | { kind: 'exercises'; index: number }
  | { kind: 'summary' };

/** Os 5 passos da spec; grupamentos e exercícios se repetem para cada treino. */
const STEP_NUMBER: Readonly<Record<Step['kind'], number>> = { schedule: 1, split: 2, groups: 3, exercises: 4, summary: 5 };
const STEP_COUNT = 5;

function draftOf(exerciseId: string): DraftExercise {
  return {
    exerciseId,
    sets: String(DEFAULT_PRESCRIPTION.plannedSets),
    reps: String(DEFAULT_PRESCRIPTION.repMin),
    rest: String(DEFAULT_PRESCRIPTION.restSeconds),
  };
}

/** Texto do campo → número (inteiro ou não, `NaN` se vazio); os limites são do domínio. */
function numberOf(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text.trim());
}

/** Campos do passo 4 → `PlanExercise`, ou a mensagem do primeiro problema (limites de PRESCRIPTION_LIMITS). */
function toPlanExercises(workout: DraftWorkout, nameOf: (id: string) => string): PlanExercise[] | string {
  const result: PlanExercise[] = [];
  for (const d of workout.exercises) {
    const reps = numberOf(d.reps);
    const exercise: PlanExercise = {
      exerciseId: d.exerciseId,
      plannedSets: numberOf(d.sets),
      repMin: reps,
      repMax: reps,
      restSeconds: numberOf(d.rest),
    };
    const problem = prescriptionError(exercise, nameOf(d.exerciseId));
    if (problem !== undefined) return problem;
    result.push(exercise);
  }
  return result;
}

function weekdayNames(weekdays: readonly Weekday[]): string {
  return WEEKDAYS.filter((w) => weekdays.includes(w.value))
    .map((w) => w.label)
    .join(', ');
}

/**
 * Assistente (H18): vezes por semana e dias → divisão (A…ABCDE) → grupamentos
 * de cada treino → exercícios desses grupos (busca, filtro de equipamento,
 * "Sugerir") → resumo e "Criar treino". Padrões com "padrão, ajuste como quiser".
 */
export function TrainingWizard({ data, onCreated, onManual }: TrainingWizardProps) {
  const [step, setStep] = useState<Step>({ kind: 'schedule' });
  const [timesPerWeek, setTimesPerWeek] = useState(DEFAULT_TIMES);
  const [weekdays, setWeekdays] = useState<Weekday[]>([]);
  const [splitSize, setSplitSize] = useState<SplitSize | undefined>(undefined);
  const [workouts, setWorkouts] = useState<DraftWorkout[]>([]);
  const [catalog, setCatalog] = useState<ExerciseDefinition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Trava síncrona contra duplo toque em "Criar treino". */
  const creating = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** Na abertura o foco fica onde está (a aba Treino tem o seu h1); a cada passo, vai ao título. */
  const firstStep = useRef(true);

  useEffect(() => {
    let alive = true;
    data.training
      .listExercises()
      .then((list) => {
        if (alive) setCatalog(list);
      })
      .catch(() => {
        if (alive) setError('Não foi possível carregar os exercícios. Tente abrir a aba de novo.');
      });
    return () => {
      alive = false;
    };
  }, [data]);

  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    titleRef.current?.focus();
  }, [step]);

  const byId = new Map((catalog ?? []).map((e) => [e.id, e]));
  const nameOf = (id: string): string => byId.get(id)?.name ?? 'exercício';

  function go(next: Step): void {
    setError(null);
    setStep(next);
  }

  function updateWorkout(index: number, change: (w: DraftWorkout) => DraftWorkout): void {
    setWorkouts((list) => list.map((w, i) => (i === index ? change(w) : w)));
  }

  function wizardInput(list: readonly DraftWorkout[], exercises: readonly PlanExercise[][] = []): WizardInput {
    return {
      timesPerWeek,
      weekdays,
      splitSize: splitSize ?? SPLIT_SIZES[0],
      workouts: list.map((w, i) => ({ label: w.label, groups: w.groups, exercises: exercises[i] ?? [] })),
    };
  }

  /** Mostra o erro de validação, se houver; devolve se o passo pode avançar. */
  function check(result: { ok: true } | { ok: false; errors: string[] }): boolean {
    if (result.ok) return true;
    setError(result.errors.join(' '));
    return false;
  }

  function onContinue(event: Event): void {
    event.preventDefault();
    switch (step.kind) {
      case 'schedule':
        if (check(validateWizard(wizardInput([]), 'schedule'))) go({ kind: 'split' });
        return;
      case 'split': {
        if (splitSize === undefined) {
          setError('Escolha uma divisão de A a ABCDE.');
          return;
        }
        const labels = splitLabels(splitSize);
        // Mantém o que já foi escolhido nos treinos que continuam existindo.
        const next = labels.map((label, i) => ({ ...(workouts[i] ?? { groups: [], exercises: [] }), label }));
        setWorkouts(next);
        go({ kind: 'groups', index: 0 });
        return;
      }
      case 'groups': {
        const workout = workouts[step.index];
        if (!workout || !check(validateWizard(wizardInput([workout]), 'groups'))) return;
        // Exercícios de grupos desmarcados saem do treino.
        const keep = new Set(workout.groups);
        updateWorkout(step.index, (w) => ({
          ...w,
          exercises: w.exercises.filter((d) => {
            const exercise = byId.get(d.exerciseId);
            const group = exercise ? muscleGroupOf(exercise) : undefined;
            return group !== undefined && keep.has(group);
          }),
        }));
        go({ kind: 'exercises', index: step.index });
        return;
      }
      case 'exercises': {
        const workout = workouts[step.index];
        if (!workout) return;
        const planned = toPlanExercises(workout, nameOf);
        if (typeof planned === 'string') {
          setError(planned);
          return;
        }
        if (!check(validateWizard(wizardInput([workout], [planned]), 'exercises'))) return;
        go(step.index + 1 < workouts.length ? { kind: 'groups', index: step.index + 1 } : { kind: 'summary' });
        return;
      }
      case 'summary':
        void create();
        return;
    }
  }

  function onBack(): void {
    switch (step.kind) {
      case 'split':
        go({ kind: 'schedule' });
        return;
      case 'groups':
        go(step.index === 0 ? { kind: 'split' } : { kind: 'exercises', index: step.index - 1 });
        return;
      case 'exercises':
        go({ kind: 'groups', index: step.index });
        return;
      case 'summary':
        go({ kind: 'exercises', index: workouts.length - 1 });
        return;
      case 'schedule':
        return;
    }
  }

  async function create(): Promise<void> {
    if (creating.current) return;
    const planned: PlanExercise[][] = [];
    for (const w of workouts) {
      const exercises = toPlanExercises(w, nameOf);
      if (typeof exercises === 'string') {
        setError(exercises);
        return;
      }
      planned.push(exercises);
    }
    creating.current = true;
    setBusy(true);
    setError(null);
    try {
      const nowUtc = new Date().toISOString();
      const plan = buildPlanFromWizard(wizardInput(workouts, planned), crypto.randomUUID(), nowUtc);
      await data.training.savePlan(plan);
      onCreated(plan);
    } catch {
      // Só libera a trava se não gravou: depois de criado, o assistente sai da tela.
      creating.current = false;
      setBusy(false);
      setError('Não foi possível criar o treino. Tente de novo.');
    }
  }

  function toggleWeekday(day: Weekday): void {
    setWeekdays((list) => (list.includes(day) ? list.filter((d) => d !== day) : [...list, day]));
  }

  function toggleGroup(index: number, group: MuscleGroup): void {
    updateWorkout(index, (w) => ({
      ...w,
      groups: w.groups.includes(group) ? w.groups.filter((g) => g !== group) : [...w.groups, group],
    }));
  }

  /** Atalho: marca os grupos; se já estavam todos marcados, desmarca. */
  function applyShortcut(index: number, groups: readonly MuscleGroup[]): void {
    updateWorkout(index, (w) => {
      const all = groups.every((g) => w.groups.includes(g));
      return {
        ...w,
        groups: all ? w.groups.filter((g) => !groups.includes(g)) : [...w.groups, ...groups.filter((g) => !w.groups.includes(g))],
      };
    });
  }

  /** O mesmo exercício não entra duas vezes no mesmo treino: tocar de novo tira. */
  function toggleExercise(index: number, exercise: ExerciseDefinition): void {
    updateWorkout(index, (w) => ({
      ...w,
      exercises: w.exercises.some((d) => d.exerciseId === exercise.id)
        ? w.exercises.filter((d) => d.exerciseId !== exercise.id)
        : [...w.exercises, draftOf(exercise.id)],
    }));
  }

  function suggest(index: number): void {
    if (!catalog) return;
    updateWorkout(index, (w) => {
      const present = new Set(w.exercises.map((d) => d.exerciseId));
      const added = suggestExercises(catalog, w.groups).filter((e) => !present.has(e.exerciseId));
      return { ...w, exercises: [...w.exercises, ...added.map((e) => draftOf(e.exerciseId))] };
    });
  }

  function setField(index: number, exerciseId: string, field: 'sets' | 'reps' | 'rest', value: string): void {
    updateWorkout(index, (w) => ({
      ...w,
      exercises: w.exercises.map((d) => (d.exerciseId === exerciseId ? { ...d, [field]: value } : d)),
    }));
  }

  const workout = step.kind === 'groups' || step.kind === 'exercises' ? workouts[step.index] : undefined;
  const title =
    step.kind === 'schedule'
      ? 'Quantas vezes por semana?'
      : step.kind === 'split'
        ? 'Divisão dos treinos'
        : step.kind === 'groups'
          ? `Grupamentos do treino ${workout?.label ?? ''}`
          : step.kind === 'exercises'
            ? `Exercícios do treino ${workout?.label ?? ''}`
            : 'Resumo';
  const errorId = 'assistente-erro';

  function body() {
    if (step.kind === 'schedule') {
      return (
        <>
          <div class="field">
            <label for="assistente-vezes">Vezes por semana</label>
            <select
              id="assistente-vezes"
              value={String(timesPerWeek)}
              onChange={(e) => setTimesPerWeek(Number(e.currentTarget.value))}
            >
              {TIMES_OPTIONS.map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <fieldset class="wizard__options" aria-describedby="assistente-dias-dica">
            <legend>Dias da semana</legend>
            <p id="assistente-dias-dica" class="field__hint">
              Marque {timesPerWeek} dias.
            </p>
            {WEEKDAYS.map((w) => (
              <label key={w.value} class="wizard__option">
                <input type="checkbox" checked={weekdays.includes(w.value)} onChange={() => toggleWeekday(w.value)} />
                {w.label}
              </label>
            ))}
          </fieldset>
        </>
      );
    }

    if (step.kind === 'split') {
      return (
        <fieldset class="wizard__options" aria-labelledby="assistente-titulo" aria-describedby="assistente-divisao-dica">
          <p id="assistente-divisao-dica" class="field__hint">
            Cada letra é um treino diferente. A fila segue A, B, C… nos dias marcados.
          </p>
          {SPLIT_SIZES.map((size) => {
            const letters = splitLabels(size).join('');
            return (
              <label key={size} class="wizard__option">
                <input type="radio" name="assistente-divisao" checked={splitSize === size} onChange={() => setSplitSize(size)} />
                {letters} ({size} {size === 1 ? 'treino' : 'treinos'})
              </label>
            );
          })}
        </fieldset>
      );
    }

    if (step.kind === 'groups' && workout) {
      const index = step.index;
      return (
        <>
          <div class="wizard__shortcuts" role="group" aria-label="Atalhos">
            {SHORTCUTS.map((s) => (
              <button
                key={s.label}
                type="button"
                class="btn"
                aria-pressed={s.groups.every((g) => workout.groups.includes(g))}
                onClick={() => applyShortcut(index, s.groups)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <fieldset class="wizard__options wizard__options--grid" aria-describedby="assistente-grupos-dica">
            <legend>Grupamentos</legend>
            <p id="assistente-grupos-dica" class="field__hint">
              Abdômen fica à parte: os atalhos não o marcam.
            </p>
            {MUSCLE_GROUPS.map((g) => (
              <label key={g} class="wizard__option">
                <input type="checkbox" checked={workout.groups.includes(g)} onChange={() => toggleGroup(index, g)} />
                {MUSCLE_GROUP_LABELS[g]}
              </label>
            ))}
          </fieldset>
        </>
      );
    }

    if (step.kind === 'exercises' && workout) {
      const index = step.index;
      const count = workout.exercises.length;
      return (
        <>
          <div class="wizard__suggest">
            <button type="button" class="btn" onClick={() => suggest(index)}>
              Sugerir
            </button>
            <p class="muted" role="status">
              {count === 0 ? 'Nenhum exercício escolhido.' : `${count} ${count === 1 ? 'exercício escolhido' : 'exercícios escolhidos'}.`}
            </p>
          </div>
          <ExercisePicker
            catalog={catalog ?? []}
            groups={workout.groups}
            selectedIds={workout.exercises.map((d) => d.exerciseId)}
            onToggle={(e) => toggleExercise(index, e)}
            label={`Lista para o treino ${workout.label}`}
          />
          <div class="wizard__chosen">
            <h3>No treino {workout.label}</h3>
            <p class="field__hint">
              Séries, repetições e descanso começam em {DEFAULT_PRESCRIPTION.plannedSets} × {DEFAULT_PRESCRIPTION.repMin},{' '}
              {DEFAULT_PRESCRIPTION.restSeconds} s: padrão, ajuste como quiser.
            </p>
            {workout.exercises.map((d) => {
              const base = `assistente-${workout.label}-${d.exerciseId}`;
              return (
                <fieldset key={d.exerciseId} class="card wizard__exercise">
                  <legend>{nameOf(d.exerciseId)}</legend>
                  <div class="wizard__numbers">
                    {(
                      [
                        ['sets', 'Séries', PRESCRIPTION_LIMITS.sets],
                        ['reps', 'Repetições', PRESCRIPTION_LIMITS.reps],
                        ['rest', 'Descanso (s)', PRESCRIPTION_LIMITS.restSeconds],
                      ] as const
                    ).map(([field, label, limits]) => (
                      <div key={field} class="field">
                        <label for={`${base}-${field}`}>{label}</label>
                        <input
                          id={`${base}-${field}`}
                          type="number"
                          inputMode="numeric"
                          min={limits.min}
                          max={limits.max}
                          step={1}
                          value={d[field]}
                          onInput={(e) => setField(index, d.exerciseId, field, e.currentTarget.value)}
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        </>
      );
    }

    // Resumo: só leitura.
    return (
      <>
        <p>
          <strong>Dias:</strong> {weekdayNames(weekdays)} ({timesPerWeek} vezes por semana)
        </p>
        {workouts.map((w) => (
          <div key={w.label} class="card wizard__summary">
            <h3>Treino {w.label}</h3>
            <p class="muted">{w.groups.map((g) => MUSCLE_GROUP_LABELS[g]).join(', ')}</p>
            <ul>
              {w.exercises.map((d) => (
                <li key={d.exerciseId}>
                  {nameOf(d.exerciseId)}
                  <span class="muted">
                    {' '}
                    · {d.sets} × {d.reps}, descanso {d.rest} s
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p class="field__hint">Depois de criado, o treino pode ser editado como qualquer divisão.</p>
      </>
    );
  }

  // O catálogo é lido uma vez, antes do primeiro passo (o passo 4 depende dele).
  if (!catalog) {
    return (
      <section class="wizard card" aria-label="Assistente de treino">
        {error ? (
          <p class="field__error" role="alert">
            {error}
          </p>
        ) : (
          <p class="muted">Carregando…</p>
        )}
      </section>
    );
  }

  return (
    <section class="wizard card" aria-label="Assistente de treino">
      <p class="muted wizard__progress">
        Passo {STEP_NUMBER[step.kind]} de {STEP_COUNT}
      </p>
      <h2 id="assistente-titulo" class="wizard__title" tabIndex={-1} ref={titleRef}>
        {title}
      </h2>
      <form class="wizard__form" onSubmit={onContinue} noValidate aria-describedby={error ? errorId : undefined}>
        {body()}
        {error && (
          <p id={errorId} class="field__error" role="alert">
            {error}
          </p>
        )}
        <div class="form__actions">
          <button type="submit" class="btn btn--primary" disabled={busy}>
            {step.kind === 'summary' ? 'Criar treino' : 'Continuar'}
          </button>
          {step.kind !== 'schedule' && (
            <button type="button" class="btn" disabled={busy} onClick={onBack}>
              Voltar
            </button>
          )}
          {step.kind === 'schedule' && onManual && (
            <button type="button" class="btn" onClick={onManual}>
              Prefiro montar sozinho
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
