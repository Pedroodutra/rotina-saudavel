import { useState } from 'preact/hooks';
import { suggestLastValues, suggestProgression, workingSetCount } from '../../domain/training/sets';
import type { ExerciseDefinition, PlanExercise, SetLog } from '../../domain/training/types';

/** Dados para gravar uma série (a tela completa sessão, snapshot e horário). */
export type SetEntry = Pick<SetLog, 'isWarmup'> & Partial<Pick<SetLog, 'loadGrams' | 'reps' | 'durationSeconds'>>;

interface SetLoggerProps {
  exercise: ExerciseDefinition;
  planExercise: PlanExercise;
  /** Histórico do exercício, mais recente primeiro (inclui a sessão atual). */
  history: readonly SetLog[];
  sessionId: string;
  busy: boolean;
  onLog: (entry: SetEntry) => Promise<boolean>;
  /** Todas as séries de trabalho planejadas já feitas nesta sessão (H20). */
  done?: boolean;
  /** Veio de outro treino deste ciclo (H20). */
  extra?: boolean;
}

const KG_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

export function formatKg(grams: number): string {
  return `${KG_FMT.format(grams / 1000)} kg`;
}

/** Valor do campo de carga (em kg, ponto decimal, como o <input type="number"> espera). */
function kgField(grams: number | undefined): string {
  return grams === undefined ? '' : String(grams / 1000);
}

function parseNumber(text: string): number | undefined {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() === '' || !Number.isFinite(value) ? undefined : value;
}

/** Séries da última sessão anterior à atual (para a dupla progressão). */
function lastSessionSets(history: readonly SetLog[], currentSessionId: string): SetLog[] {
  const previous = history.filter((s) => s.sessionId !== currentSessionId);
  const lastSessionId = previous[0]?.sessionId;
  return lastSessionId ? previous.filter((s) => s.sessionId === lastSessionId) : [];
}

function plannedRange(plan: PlanExercise): string {
  const { repMin, repMax } = plan;
  if (repMin !== undefined && repMax !== undefined) return repMin === repMax ? ` × ${repMin}` : ` × ${repMin}–${repMax}`;
  if (repMax !== undefined) return ` × até ${repMax}`;
  return '';
}

/** Repetições planejadas para pré-preencher sem histórico (o começo da faixa). */
function plannedReps(plan: PlanExercise): number | undefined {
  return plan.repMin ?? plan.repMax;
}

/**
 * Registrador de séries de um exercício: pré-preenche com os últimos valores de
 * trabalho ou, sem histórico, com as repetições planejadas.
 */
export function SetLogger({ exercise, planExercise, history, sessionId, busy, onLog, done = false, extra = false }: SetLoggerProps) {
  const mode = exercise.trackingMode;
  const [last] = useState(() => suggestLastValues(history, exercise.id));
  const [load, setLoad] = useState(() => kgField(last?.loadGrams));
  const [reps, setReps] = useState(() => {
    const initial = last ? last.reps : plannedReps(planExercise);
    return initial === undefined ? '' : String(initial);
  });
  const [duration, setDuration] = useState(() =>
    last?.durationSeconds === undefined ? '' : String(last.durationSeconds),
  );
  const [warmup, setWarmup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progression, setProgression] = useState(() =>
    suggestProgression(planExercise, mode, lastSessionSets(history, sessionId), exercise.loadIncrementGrams),
  );

  const doneHere = history.filter((s) => s.sessionId === sessionId);
  const workingDone = workingSetCount(doneHere);
  const idBase = `serie-${exercise.id}`;

  function acceptProgression(): void {
    if (!progression) return;
    setLoad(kgField(progression.suggestedLoadGrams));
    setProgression(null);
  }

  async function submit(event: Event): Promise<void> {
    event.preventDefault();
    const entry: SetEntry = { isWarmup: warmup };
    if (mode === 'duration_seconds') {
      const seconds = parseNumber(duration);
      if (seconds === undefined || seconds <= 0) return setError('Informe a duração em segundos.');
      entry.durationSeconds = Math.round(seconds);
    } else {
      const repsValue = parseNumber(reps);
      if (repsValue === undefined || !Number.isInteger(repsValue) || repsValue < 0) {
        return setError('Informe as repetições (número inteiro).');
      }
      entry.reps = repsValue;
      if (mode === 'weight_reps') {
        const kg = parseNumber(load);
        if (kg === undefined || kg < 0) return setError('Informe a carga em kg.');
        entry.loadGrams = Math.round(kg * 1000);
      }
    }
    setError(null);
    if (await onLog(entry)) setWarmup(false);
  }

  return (
    <fieldset class={done ? 'card set-logger set-logger--done' : 'card set-logger'}>
      <legend class="set-logger__legend">{exercise.name}</legend>
      {(extra || done) && (
        <p class="set-logger__tags">
          {/* Espaços entre os selos: o texto não gruda no nome nem no plano. */}{' '}
          {extra && <span class="tag">extra deste ciclo</span>}
          {extra && done && ' '}
          {done && <span class="tag tag--done">Feito</span>}{' '}
        </p>
      )}
      <p class="card__detail">
        Plano: {planExercise.plannedSets} séries{plannedRange(planExercise)}
        {planExercise.restSeconds !== undefined && ` · descanso ${planExercise.restSeconds} s`}
      </p>
      <p class="set-logger__progress" aria-live="polite">
        Séries de trabalho: {workingDone} de {planExercise.plannedSets}
      </p>

      {progression && (
        <div class="set-logger__suggestion">
          <p>
            Você bateu o topo da faixa. Sugestão: subir de {formatKg(progression.currentLoadGrams)} para{' '}
            <strong>{formatKg(progression.suggestedLoadGrams)}</strong>.
          </p>
          <div class="card__actions">
            <button type="button" class="btn btn--primary" onClick={acceptProgression}>
              Aceitar
            </button>
            <button type="button" class="btn" onClick={() => setProgression(null)}>
              Recusar
            </button>
          </div>
        </div>
      )}

      <form class="set-logger__form" onSubmit={(e) => void submit(e)}>
        {mode === 'weight_reps' && (
          <label class="field" for={`${idBase}-carga`}>
            <span>Carga (kg)</span>
            <input
              id={`${idBase}-carga`}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={load}
              onInput={(e) => setLoad(e.currentTarget.value)}
            />
          </label>
        )}
        {mode !== 'duration_seconds' ? (
          <label class="field" for={`${idBase}-reps`}>
            <span>Repetições</span>
            <input
              id={`${idBase}-reps`}
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              value={reps}
              onInput={(e) => setReps(e.currentTarget.value)}
            />
          </label>
        ) : (
          <label class="field" for={`${idBase}-duracao`}>
            <span>Duração (s)</span>
            <input
              id={`${idBase}-duracao`}
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              value={duration}
              onInput={(e) => setDuration(e.currentTarget.value)}
            />
          </label>
        )}
        <label class="field field--check" for={`${idBase}-aquecimento`}>
          <input
            id={`${idBase}-aquecimento`}
            type="checkbox"
            checked={warmup}
            onChange={(e) => setWarmup(e.currentTarget.checked)}
          />
          <span>Aquecimento</span>
        </label>
        {error && (
          <p role="alert" class="set-logger__error">
            {error}
          </p>
        )}
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Registrar série
        </button>
      </form>

      {doneHere.length > 0 && (
        <ol class="set-logger__done" aria-label={`Séries registradas de ${exercise.name}`}>
          {[...doneHere].reverse().map((s) => (
            <li key={s.id}>
              {s.loadGrams !== undefined && `${formatKg(s.loadGrams)} × `}
              {s.reps !== undefined && `${s.reps} reps`}
              {s.durationSeconds !== undefined && `${s.durationSeconds} s`}
              {s.isWarmup && ' (aquecimento)'}
            </li>
          ))}
        </ol>
      )}
    </fieldset>
  );
}
