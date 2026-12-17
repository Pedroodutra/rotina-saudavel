import { useEffect, useRef, useState } from 'preact/hooks';
import type { WeightCondition } from '../../domain/energy';
import {
  describeStrengthChange,
  E1RM_FORMULA_LABEL,
  E1RM_FORMULA_VERSION,
  E1RM_MARGIN,
  EVOLUTION_NOTE,
  MOVING_AVERAGE_DAYS,
  type ConsistencyWeek,
  type EvolutionPart,
  type StrengthMark,
  type WeightPoint,
} from '../../domain/evolution';
import { dayNumberToLocalDate, deviceTimeZone, localDateToDayNumber, utcToLocalDate } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import { WEIGHT_CONDITION_LABEL } from '../components/post-workout';
import { TrendChart } from '../components/trend-chart';
import type { ScreenProps } from '../tabs';
import './evolution.css';

/** Ordem fixa das partes na tela e na lista gravada em `evolutionHidden`. */
const PARTS: readonly EvolutionPart[] = ['strength', 'weight', 'consistency'];
const PART_LABEL: Record<EvolutionPart, string> = { strength: 'Força', weight: 'Peso', consistency: 'Constância' };

/** Constância: as últimas 4 semanas (a atual incluída). */
const CONSISTENCY_DAYS = 28;
/** Pesagens por condição no gráfico (o `TrendChart` foi feito para até ~30 pontos). */
const MAX_WEIGHT_POINTS = 30;

type WeightKey = WeightCondition | 'unknown';
type WeightData = Partial<Record<WeightKey, WeightPoint[]>>;
const WEIGHT_KEYS: readonly WeightKey[] = ['fasting', 'post_workout', 'other', 'unknown'];
const WEIGHT_KEY_LABEL: Record<WeightKey, string> = { ...WEIGHT_CONDITION_LABEL, unknown: 'sem condição informada' };

const KG_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const INT_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

function kg(grams: number): string {
  return `${KG_FMT.format(grams / 1000)} kg`;
}

/** "2026-10-01" → "01/10". */
function dayMonth(date: LocalDate): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

function workoutsText(n: number): string {
  return n === 1 ? '1 treino' : `${n} treinos`;
}

interface Loaded {
  hidden: EvolutionPart[];
  exercises: Array<{ exerciseId: string; name: string }>;
  /** `undefined` com o Balanço desligado: a parte Peso não existe. */
  weight: WeightData | undefined;
  consistency: ConsistencyWeek[];
}

async function loadEvolution(data: ScreenProps['data']): Promise<Loaded> {
  const profile = await data.profile.get();
  const today = utcToLocalDate(new Date().toISOString(), profile?.timeZoneId ?? deviceTimeZone());
  const from = dayNumberToLocalDate(localDateToDayNumber(today) - (CONSISTENCY_DAYS - 1));
  const [exercises, weight, consistency] = await Promise.all([
    data.evolution.strengthExercises(),
    data.evolution.weight(),
    data.evolution.consistency(from, today),
  ]);
  return { hidden: [...(profile?.evolutionHidden ?? [])], exercises, weight, consistency };
}

function partTitleId(part: EvolutionPart): string {
  return `evolucao-${part}-titulo`;
}

function showButtonId(part: EvolutionPart): string {
  return `evolucao-mostrar-${part}`;
}

/**
 * Evolução (H25): Força, Peso e Constância, cada parte escondível. Textos só
 * descrevem; fórmula, margem e versão visíveis; lembrete fixo sobre a balança.
 */
export function EvolutionScreen({ data }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Para onde vai o foco depois de esconder ou mostrar (o botão tocado sai da tela). */
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    loadEvolution(data)
      .then((next) => {
        if (mounted.current) setLoaded(next);
      })
      .catch(() => {
        if (mounted.current) setError('Não foi possível carregar a Evolução. Tente abrir de novo.');
      });
    return () => {
      mounted.current = false;
    };
  }, [data]);

  useEffect(() => {
    if (focusTarget === null) return;
    document.getElementById(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  async function setHidden(part: EvolutionPart, hide: boolean): Promise<void> {
    if (!loaded || saving) return;
    const next = PARTS.filter((p) => (p === part ? hide : loaded.hidden.includes(p)));
    setSaving(true);
    setError(null);
    try {
      await data.profile.update({ evolutionHidden: next });
      if (!mounted.current) return;
      setLoaded({ ...loaded, hidden: next });
      setFocusTarget(hide ? showButtonId(part) : partTitleId(part));
    } catch {
      if (mounted.current) setError('Não foi possível salvar a escolha. Tente de novo.');
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const available = PARTS.filter((p) => p !== 'weight' || loaded?.weight !== undefined);
  const visible = (part: EvolutionPart): boolean => available.includes(part) && !(loaded?.hidden.includes(part) ?? false);
  const hiddenParts = loaded ? available.filter((p) => loaded.hidden.includes(p)) : [];

  function hideButton(part: EvolutionPart) {
    return (
      <button type="button" class="btn evolution__toggle" disabled={saving} onClick={() => void setHidden(part, true)}>
        Esconder {PART_LABEL[part]}
      </button>
    );
  }

  return (
    <section aria-labelledby="evolucao-titulo" class="evolution">
      <h1 id="evolucao-titulo">Evolução</h1>
      <p class="evolution__note">{EVOLUTION_NOTE}</p>

      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}

      {!loaded ? (
        !error && <p class="muted">Carregando…</p>
      ) : (
        <>
          {visible('strength') && (
            <section aria-labelledby={partTitleId('strength')} class="card evolution__part">
              <div class="evolution__head">
                <h2 id={partTitleId('strength')} tabIndex={-1}>
                  {PART_LABEL.strength}
                </h2>
                {hideButton('strength')}
              </div>
              <StrengthPart data={data} exercises={loaded.exercises} />
            </section>
          )}

          {visible('weight') && loaded.weight && (
            <section aria-labelledby={partTitleId('weight')} class="card evolution__part">
              <div class="evolution__head">
                <h2 id={partTitleId('weight')} tabIndex={-1}>
                  {PART_LABEL.weight}
                </h2>
                {hideButton('weight')}
              </div>
              <WeightPart weight={loaded.weight} />
            </section>
          )}

          {visible('consistency') && (
            <section aria-labelledby={partTitleId('consistency')} class="card evolution__part">
              <div class="evolution__head">
                <h2 id={partTitleId('consistency')} tabIndex={-1}>
                  {PART_LABEL.consistency}
                </h2>
                {hideButton('consistency')}
              </div>
              <ConsistencyPart weeks={loaded.consistency} />
            </section>
          )}

          {hiddenParts.length > 0 && (
            <div class="evolution__hidden">
              <p class="muted">Partes escondidas:</p>
              <div class="card__actions">
                {hiddenParts.map((part) => (
                  <button
                    key={part}
                    id={showButtonId(part)}
                    type="button"
                    class="btn"
                    disabled={saving}
                    onClick={() => void setHidden(part, false)}
                  >
                    Mostrar {PART_LABEL[part]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StrengthPart({ data, exercises }: { data: ScreenProps['data']; exercises: Loaded['exercises'] }) {
  const [exerciseId, setExerciseId] = useState<string>(exercises[0]?.exerciseId ?? '');
  const [marks, setMarks] = useState<StrengthMark[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (exerciseId === '') return;
    let active = true;
    setMarks(null);
    setError(null);
    data.evolution
      .strength(exerciseId)
      .then((next) => {
        if (active) setMarks(next);
      })
      .catch(() => {
        if (active) setError('Não foi possível carregar as marcas deste exercício.');
      });
    return () => {
      active = false;
    };
  }, [data, exerciseId]);

  if (exercises.length === 0) {
    return <p class="muted">Ainda não há séries com carga e repetições registradas.</p>;
  }

  const name = exercises.find((e) => e.exerciseId === exerciseId)?.name ?? '';
  const phrase = marks ? describeStrengthChange(name, marks) : undefined;
  const margin = Math.round(E1RM_MARGIN * 100);

  return (
    <div class="evolution__body">
      <label class="field" for="evolucao-exercicio">
        <span>Exercício</span>
        <select id="evolucao-exercicio" value={exerciseId} onChange={(e) => setExerciseId(e.currentTarget.value)}>
          {exercises.map((e) => (
            <option key={e.exerciseId} value={e.exerciseId}>
              {e.name}
            </option>
          ))}
        </select>
      </label>

      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
      {!marks && !error && <p class="muted">Carregando…</p>}
      {marks && (
        <>
          {phrase && <p class="evolution__phrase">{phrase}.</p>}
          <h3 class="evolution__subtitle">Melhor série de cada dia</h3>
          <ol class="evolution__marks">
            {marks.map((m) => (
              <li key={m.date}>
                <span class="evolution__date">{dayMonth(m.date)}</span> · {kg(m.loadGrams)} × {m.reps} · força estimada{' '}
                <span class="evolution__num">{kg(m.e1rmGrams)}</span> (entre {kg(m.e1rmMinGrams)} e {kg(m.e1rmMaxGrams)})
              </li>
            ))}
          </ol>
          <p class="muted evolution__formula">
            Força estimada pela fórmula {E1RM_FORMULA_LABEL}, com margem de ±{margin}% · versão {E1RM_FORMULA_VERSION}. É
            uma estimativa, não uma medida.
          </p>
        </>
      )}
    </div>
  );
}

function WeightPart({ weight }: { weight: WeightData }) {
  const keys = WEIGHT_KEYS.filter((k) => (weight[k]?.length ?? 0) > 0);
  if (keys.length === 0) {
    return <p class="muted">Ainda não há pesagens registradas.</p>;
  }
  return (
    <div class="evolution__body">
      <p class="muted">
        Cada condição tem a sua linha: só pesagens na mesma condição são comparadas. A média móvel usa as pesagens dos
        últimos {MOVING_AVERAGE_DAYS} dias.
      </p>
      {keys.map((key) => {
        const points = (weight[key] ?? []).slice(-MAX_WEIGHT_POINTS);
        const condition = WEIGHT_KEY_LABEL[key];
        return (
          <div key={key} class="evolution__chart">
            <h3 class="evolution__subtitle">Peso {condition}</h3>
            <TrendChart
              title={`Peso ${condition}`}
              series={[
                {
                  id: `${key}-peso`,
                  name: 'Pesagem',
                  unit: 'kg',
                  points: points.map((p) => ({ label: dayMonth(p.date), value: p.weightGrams / 1000 })),
                },
                {
                  id: `${key}-media`,
                  name: `Média móvel de ${MOVING_AVERAGE_DAYS} dias`,
                  unit: 'kg',
                  points: points.map((p) => ({ label: dayMonth(p.date), value: p.movingAverageGrams / 1000 })),
                },
              ]}
            />
          </div>
        );
      })}
    </div>
  );
}

function ConsistencyPart({ weeks }: { weeks: readonly ConsistencyWeek[] }) {
  return (
    <div class="evolution__body">
      <p class="muted">Treinos concluídos e água média por dia com registro, nas últimas 4 semanas.</p>
      <ul class="evolution__weeks">
        {[...weeks].reverse().map((w) => (
          <li key={w.weekStart}>
            <span class="evolution__date">Semana de {dayMonth(w.weekStart)}</span>: {workoutsText(w.workoutsDone)} · água
            média {w.averageWaterMl > 0 ? `${INT_FMT.format(w.averageWaterMl)} ml` : 'sem registro'}
          </li>
        ))}
      </ul>
    </div>
  );
}
