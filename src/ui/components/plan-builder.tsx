import { useState } from 'preact/hooks';
import type { Weekday } from '../../domain/types';
import type { ExerciseDefinition, PlanExercise, TrainingPlan } from '../../domain/training/types';

interface DraftExercise {
  key: string;
  exerciseId: string;
  plannedSets: string;
  repMin: string;
  repMax: string;
  restSeconds: string;
}

interface DraftDay {
  key: string;
  label: string;
  exercises: DraftExercise[];
}

const WEEKDAYS: ReadonlyArray<{ value: Weekday; label: string }> = [
  { value: 0, label: 'Dom' },
  { value: 1, label: 'Seg' },
  { value: 2, label: 'Ter' },
  { value: 3, label: 'Qua' },
  { value: 4, label: 'Qui' },
  { value: 5, label: 'Sex' },
  { value: 6, label: 'Sáb' },
];

const newKey = (): string => crypto.randomUUID();

function emptyExercise(): DraftExercise {
  return { key: newKey(), exerciseId: '', plannedSets: '3', repMin: '8', repMax: '12', restSeconds: '90' };
}

function optionalInt(text: string): number | undefined | 'invalid' {
  if (text.trim() === '') return undefined;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 ? n : 'invalid';
}

/** Converte o rascunho em plano ou devolve a mensagem do primeiro problema. */
function buildPlan(name: string, days: DraftDay[], weekdays: Weekday[]): TrainingPlan | string {
  if (name.trim() === '') return 'Dê um nome à divisão.';
  if (days.length === 0) return 'Adicione pelo menos um dia.';
  if (weekdays.length === 0) return 'Escolha pelo menos um dia da semana para treinar.';
  const planDays: TrainingPlan['days'] = [];
  for (const [i, day] of days.entries()) {
    const n = i + 1;
    if (day.label.trim() === '') return `Dê um nome ao dia ${n}.`;
    if (day.exercises.length === 0) return `Adicione pelo menos um exercício ao dia ${n}.`;
    const exercises: PlanExercise[] = [];
    for (const ex of day.exercises) {
      if (ex.exerciseId === '') return `Escolha o exercício no dia ${n}.`;
      const sets = Number(ex.plannedSets);
      const repMin = optionalInt(ex.repMin);
      const repMax = optionalInt(ex.repMax);
      const rest = optionalInt(ex.restSeconds);
      if (!Number.isInteger(sets) || sets < 1) return `No dia ${n}, as séries devem ser um número inteiro maior que zero.`;
      if (repMin === 'invalid' || repMax === 'invalid' || rest === 'invalid') {
        return `No dia ${n}, repetições e descanso devem ser números inteiros.`;
      }
      if (repMin !== undefined && repMax !== undefined && repMin > repMax) {
        return `No dia ${n}, as reps mínimas não podem passar das máximas.`;
      }
      const planExercise: PlanExercise = { exerciseId: ex.exerciseId, plannedSets: sets };
      if (repMin !== undefined) planExercise.repMin = repMin;
      if (repMax !== undefined) planExercise.repMax = repMax;
      if (rest !== undefined) planExercise.restSeconds = rest;
      exercises.push(planExercise);
    }
    planDays.push({ id: `dia-${newKey()}`, label: day.label.trim(), exercises });
  }
  return {
    id: `plano-${newKey()}`,
    name: name.trim(),
    revision: 1,
    days: planDays,
    allowedWeekdays: [...weekdays].sort((a, b) => a - b),
    isActive: true,
  };
}

interface PlanBuilderProps {
  exercises: readonly ExerciseDefinition[];
  busy: boolean;
  onSave: (plan: TrainingPlan) => void;
  onCancel: () => void;
}

/** Montar divisão (AB, ABC…): cada dia tem exercícios, séries, faixa de reps e descanso. */
export function PlanBuilder({ exercises, busy, onSave, onCancel }: PlanBuilderProps) {
  const [name, setName] = useState('');
  const [days, setDays] = useState<DraftDay[]>([]);
  const [weekdays, setWeekdays] = useState<Weekday[]>(WEEKDAYS.map((w) => w.value));
  const [error, setError] = useState<string | null>(null);

  function updateDay(key: string, change: (day: DraftDay) => DraftDay): void {
    setDays((current) => current.map((d) => (d.key === key ? change(d) : d)));
  }

  function updateExercise(dayKey: string, exKey: string, field: keyof Omit<DraftExercise, 'key'>, value: string): void {
    updateDay(dayKey, (d) => ({
      ...d,
      exercises: d.exercises.map((e) => (e.key === exKey ? { ...e, [field]: value } : e)),
    }));
  }

  function toggleWeekday(value: Weekday, checked: boolean): void {
    setWeekdays((current) => (checked ? [...current.filter((w) => w !== value), value] : current.filter((w) => w !== value)));
  }

  function submit(event: Event): void {
    event.preventDefault();
    const result = buildPlan(name, days, weekdays);
    if (typeof result === 'string') return setError(result);
    setError(null);
    onSave(result);
  }

  return (
    <form class="plan-builder" onSubmit={submit} aria-labelledby="plan-builder-titulo">
      <h2 id="plan-builder-titulo">Montar divisão</h2>
      <label class="field" for="divisao-nome">
        <span>Nome da divisão</span>
        <input id="divisao-nome" type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} />
      </label>

      <fieldset class="plan-builder__weekdays">
        <legend>Dias da semana em que dá para treinar</legend>
        {WEEKDAYS.map((w) => (
          <label key={w.value} class="field--check">
            <input
              type="checkbox"
              checked={weekdays.includes(w.value)}
              onChange={(e) => toggleWeekday(w.value, e.currentTarget.checked)}
            />
            <span>{w.label}</span>
          </label>
        ))}
      </fieldset>

      {days.map((day, i) => {
        const dayId = `dia-${day.key}`;
        return (
          <fieldset key={day.key} class="card plan-builder__day">
            <legend>{`Dia ${i + 1}`}</legend>
            <label class="field" for={`${dayId}-nome`}>
              <span>Nome do dia</span>
              <input
                id={`${dayId}-nome`}
                type="text"
                placeholder="Ex.: Treino A, Peito"
                value={day.label}
                onInput={(e) => {
                  const value = e.currentTarget.value;
                  updateDay(day.key, (d) => ({ ...d, label: value }));
                }}
              />
            </label>
            {day.exercises.map((ex) => {
              const exId = `${dayId}-${ex.key}`;
              const numberField = (field: 'plannedSets' | 'repMin' | 'repMax' | 'restSeconds', label: string) => (
                <label class="field" for={`${exId}-${field}`}>
                  <span>{label}</span>
                  <input
                    id={`${exId}-${field}`}
                    type="number"
                    inputMode="numeric"
                    min={field === 'plannedSets' ? '1' : '0'}
                    step="1"
                    value={ex[field]}
                    onInput={(e) => updateExercise(day.key, ex.key, field, e.currentTarget.value)}
                  />
                </label>
              );
              return (
                <div key={ex.key} class="plan-builder__exercise">
                  <label class="field" for={`${exId}-exercicio`}>
                    <span>Exercício</span>
                    <select
                      id={`${exId}-exercicio`}
                      value={ex.exerciseId}
                      onChange={(e) => updateExercise(day.key, ex.key, 'exerciseId', e.currentTarget.value)}
                    >
                      <option value="">Escolha…</option>
                      {exercises.map((def) => (
                        <option key={def.id} value={def.id}>
                          {def.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div class="plan-builder__numbers">
                    {numberField('plannedSets', 'Séries')}
                    {numberField('repMin', 'Reps mínimas')}
                    {numberField('repMax', 'Reps máximas')}
                    {numberField('restSeconds', 'Descanso (s)')}
                  </div>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => updateDay(day.key, (d) => ({ ...d, exercises: d.exercises.filter((e) => e.key !== ex.key) }))}
                  >
                    Remover este exercício
                  </button>
                </div>
              );
            })}
            <div class="card__actions">
              <button
                type="button"
                class="btn"
                onClick={() => updateDay(day.key, (d) => ({ ...d, exercises: [...d.exercises, emptyExercise()] }))}
              >
                Adicionar exercício
              </button>
              <button type="button" class="btn" onClick={() => setDays((c) => c.filter((d) => d.key !== day.key))}>
                Remover dia
              </button>
            </div>
          </fieldset>
        );
      })}

      <div class="card__actions">
        <button
          type="button"
          class="btn"
          onClick={() => setDays((c) => [...c, { key: newKey(), label: '', exercises: [] }])}
        >
          Adicionar dia
        </button>
      </div>

      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
      <div class="card__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar divisão
        </button>
        <button type="button" class="btn" onClick={() => onCancel()}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
