import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { WEIGHT_CONDITIONS, type WeightCondition } from '../../domain/energy';
import { POST_WORKOUT_WATER_SHORTCUTS_ML } from '../../domain/post-workout';
import { parseDecimalMilli } from './food-form';

interface PostWorkoutProps {
  /** Mostrar a pergunta de pesagem (`shouldAskWeighIn`). */
  askWeighIn: boolean;
  onWater: (amountMl: number) => void;
  onWeighIn: (weightGrams: number, condition: WeightCondition) => void;
  onDone: () => void;
  /**
   * Levar o foco para o título ao aparecer (padrão) e quando volta a ser `true`.
   * A tela de Treino desliga enquanto o painel "Você não fez" está aberto.
   */
  autoFocus?: boolean;
}

/** Mesmos limites da tela de Balanço. */
const MIN_WEIGHT_GRAMS = 20_000;
const MAX_WEIGHT_GRAMS = 400_000;

export const WEIGHT_CONDITION_LABEL: Record<WeightCondition, string> = {
  fasting: 'em jejum',
  post_workout: 'depois do treino',
  other: 'outro horário',
};

function waterLabel(ml: number): string {
  return ml % 1000 === 0 ? `${ml / 1000} L` : `${ml} ml`;
}

type Step = 'water' | 'weight' | 'done';

/**
 * Fim do treino (H24): água no treino (250/500/750 ml, 1 L, campo livre) e
 * "Você se pesou hoje?" com a condição. Cada pergunta tem "Pular". Região, não diálogo.
 * As perguntas vêm uma depois da outra; cada uma é respondida uma vez só.
 */
export function PostWorkout({ askWeighIn, onWater, onWeighIn, onDone, autoFocus = true }: PostWorkoutProps) {
  const baseId = useId();
  const [step, setStep] = useState<Step>('water');
  const [customWater, setCustomWater] = useState('');
  const [weight, setWeight] = useState('');
  const [condition, setCondition] = useState<WeightCondition | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Trava síncrona: o estado `step` só muda no próximo render (toque duplo). */
  const stepRef = useRef<Step>('water');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const weightRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) titleRef.current?.focus();
  }, [autoFocus]);

  // A pergunta da água sai da tela: o foco vai para o campo de peso.
  useEffect(() => {
    if (step === 'weight') weightRef.current?.focus();
  }, [step]);

  function goTo(next: Step): void {
    stepRef.current = next;
    setError(null);
    setStep(next);
    if (next === 'done') onDone();
  }

  function answerWater(amountMl: number | null): void {
    if (stepRef.current !== 'water') return;
    if (amountMl !== null) onWater(amountMl);
    goTo(askWeighIn ? 'weight' : 'done');
  }

  function submitCustomWater(event: Event): void {
    event.preventDefault();
    const text = customWater.trim();
    const ml = /^\d+$/.test(text) ? Number(text) : Number.NaN;
    if (!Number.isSafeInteger(ml) || ml <= 0) {
      setError('Informe a água em ml, um número inteiro maior que zero (ex.: 330).');
      return;
    }
    answerWater(ml);
  }

  function submitWeight(event: Event): void {
    event.preventDefault();
    if (stepRef.current !== 'weight') return;
    const grams = parseDecimalMilli(weight);
    if (!Number.isInteger(grams) || grams < MIN_WEIGHT_GRAMS || grams > MAX_WEIGHT_GRAMS) {
      setError('Informe o peso em kg, entre 20 e 400 (ex.: 78,4).');
      return;
    }
    if (condition === null) {
      setError('Escolha quando você se pesou.');
      return;
    }
    onWeighIn(grams, condition);
    goTo('done');
  }

  const titleId = `${baseId}-titulo`;
  const errorId = `${baseId}-erro`;

  return (
    <section class="card post-workout" aria-labelledby={titleId}>
      <h2 id={titleId} class="post-workout__title" tabIndex={-1} ref={titleRef}>
        Fim do treino
      </h2>

      {step === 'water' && (
        <form class="post-workout__form" onSubmit={submitCustomWater} noValidate>
          <fieldset class="post-workout__group">
            <legend class="post-workout__legend">Quanto de água você bebeu no treino?</legend>
            <div class="post-workout__shortcuts">
              {POST_WORKOUT_WATER_SHORTCUTS_ML.map((ml) => (
                <button key={ml} type="button" class="btn" onClick={() => answerWater(ml)}>
                  {waterLabel(ml)}
                </button>
              ))}
            </div>
            <div class="post-workout__custom">
              <label class="field" for={`${baseId}-agua`}>
                <span>Outra quantidade (ml)</span>
                <input
                  id={`${baseId}-agua`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={customWater}
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby={error ? errorId : undefined}
                  onInput={(e) => setCustomWater(e.currentTarget.value)}
                />
              </label>
              <button type="submit" class="btn btn--primary">
                Somar
              </button>
            </div>
            <button type="button" class="btn" onClick={() => answerWater(null)}>
              Pular
            </button>
          </fieldset>
        </form>
      )}

      {step === 'weight' && (
        <form class="post-workout__form" onSubmit={submitWeight} noValidate>
          <fieldset class="post-workout__group">
            <legend class="post-workout__legend">Você se pesou hoje?</legend>
            <label class="field" for={`${baseId}-peso`}>
              <span>Peso (kg)</span>
              <input
                id={`${baseId}-peso`}
                ref={weightRef}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={weight}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? errorId : undefined}
                onInput={(e) => setWeight(e.currentTarget.value)}
              />
            </label>
            <div class="post-workout__conditions" role="radiogroup" aria-label="Quando você se pesou">
              {WEIGHT_CONDITIONS.map((c) => (
                <label key={c} class="field--check post-workout__condition">
                  <input
                    type="radio"
                    name={`${baseId}-condicao`}
                    value={c}
                    checked={condition === c}
                    onChange={() => setCondition(c)}
                  />
                  <span>{WEIGHT_CONDITION_LABEL[c]}</span>
                </label>
              ))}
            </div>
            <div class="card__actions">
              <button type="submit" class="btn btn--primary">
                Salvar pesagem
              </button>
              <button type="button" class="btn" onClick={() => goTo('done')}>
                Pular
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {error && (
        <p id={errorId} role="alert" class="notice">
          {error}
        </p>
      )}
    </section>
  );
}
