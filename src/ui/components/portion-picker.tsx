import { useEffect, useId, useRef, useState } from 'preact/hooks';
import {
  portionNutrients,
  portionToGramsMilli,
  type CatalogFood,
  type HouseholdMeasure,
  type Portion,
} from '../../domain/food-catalog';
import { validateConsumedQuantity } from '../../domain/nutrition';
import { formatGrams, formatKcal, formatMilli, parseDecimalMilli } from './food-form';

interface PortionPickerProps {
  food: CatalogFood;
  /** Peso da medida ajustado pela pessoa (de `foodPrefs`), por id de medida. */
  gramsOverride?: Readonly<Record<string, number>>;
  onConfirm: (portion: Portion) => void;
  /** "O meu ovo tem 60 g": grava o ajuste para aquele alimento. */
  onSaveMeasureGrams: (measureId: string, grams: number) => void;
  onCancel: () => void;
}

/** Valores do <select> para gramas e ml digitados (as medidas usam o próprio id). */
const GRAMS = 'g';
const MILLILITERS = 'ml';

/** Peso máximo de uma medida caseira (o mesmo teto da quantidade consumida). */
const MAX_MEASURE_GRAMS = 10_000;

/** Espera depois da última tecla antes de anunciar a energia (não anuncia cada dígito). */
export const ENERGY_ANNOUNCE_DELAY_MS = 600;

const gramsFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function initialUnit(food: CatalogFood): string {
  if (food.defaultKind === 'unit' && food.measures[0]) return food.measures[0].id;
  if (food.defaultKind === 'ml') return MILLILITERS;
  return GRAMS;
}

function quantityLabel(unit: string): string {
  if (unit === GRAMS) return 'Quantidade em gramas';
  if (unit === MILLILITERS) return 'Quantidade em ml';
  return 'Quantidade de unidades';
}

/** "1 unidade ≈ 50 g (aproximado)" */
function measureLine(measure: HouseholdMeasure, grams: number): string {
  return `1 ${measure.label} ≈ ${gramsFormat.format(grams)} g (aproximado)`;
}

/** Enter no campo faz a ação dele (e não envia o formulário da refeição, se houver um em volta). */
function onEnter(e: KeyboardEvent, action: () => void): void {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  action();
}

/** Peso atual da medida, para preencher o campo de ajuste ("" em g/ml). */
function weightTextOf(food: CatalogFood, unit: string, overrides: Readonly<Record<string, number>> | undefined): string {
  const measure = food.measures.find((m) => m.id === unit);
  if (!measure) return '';
  return formatMilli(Math.round((overrides?.[measure.id] ?? measure.grams) * 1000));
}

/** Porção a partir do texto digitado; `undefined` quando vazio, zero ou inválido. */
function toPortion(unit: string, quantityMilli: number, gramsPerMeasure: number | undefined): Portion | undefined {
  if (!(Number.isInteger(quantityMilli) && quantityMilli > 0)) return undefined;
  if (unit === GRAMS) return { kind: 'g', gramsMilli: quantityMilli };
  if (unit === MILLILITERS) return { kind: 'ml', mlMilli: quantityMilli };
  if (gramsPerMeasure === undefined) return undefined;
  return { kind: 'measure', measureId: unit, countMilli: quantityMilli, gramsPerMeasure };
}

/**
 * Quantidade + unidade coerente (unidade, g ou ml, com medidas caseiras), cada
 * medida com "≈ N g (aproximado)", e kcal/macros da porção na hora.
 */
export function PortionPicker({ food, gramsOverride, onConfirm, onSaveMeasureGrams, onCancel }: PortionPickerProps) {
  const [unit, setUnit] = useState(() => initialUnit(food));
  const [quantity, setQuantity] = useState('');
  const [quantityError, setQuantityError] = useState<string | null>(null);
  /** Ajustes feitos nesta tela, por cima dos que vieram de `foodPrefs`. */
  const [localGrams, setLocalGrams] = useState<Record<string, number>>({});
  const [weightText, setWeightText] = useState(() => weightTextOf(food, initialUnit(food), gramsOverride));
  const [weightError, setWeightError] = useState<string | null>(null);
  const [weightStatus, setWeightStatus] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const gramsOf = (measure: HouseholdMeasure): number => localGrams[measure.id] ?? gramsOverride?.[measure.id] ?? measure.grams;

  const measure = food.measures.find((m) => m.id === unit);
  const measureGrams = measure ? gramsOf(measure) : undefined;

  const quantityMilli = parseDecimalMilli(quantity);
  const portion = toPortion(unit, quantityMilli, measureGrams);
  const gramsMilli = portion ? portionToGramsMilli(food, portion) : undefined;
  const nutrients = portion ? portionNutrients(food, portion) : undefined;

  /** Só a linha de energia vai para o leitor de tela, um pouco depois da última mudança. */
  const energyLine = nutrients ? `Energia: ${formatKcal(nutrients.energyMilliKcal)}` : '';
  const [announcedEnergy, setAnnouncedEnergy] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setAnnouncedEnergy(energyLine), ENERGY_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(id);
  }, [energyLine]);

  // Ids únicos: a porção aparece no registro da refeição e no formulário de horário ao mesmo tempo.
  const baseId = useId();
  const ids = { unit: `${baseId}-unidade`, quantity: `${baseId}-quantidade`, weight: `${baseId}-peso`, title: `${baseId}-titulo` };

  function changeUnit(next: string): void {
    setUnit(next);
    setQuantityError(null);
    setWeightText(weightTextOf(food, next, { ...gramsOverride, ...localGrams }));
    setWeightError(null);
    setWeightStatus('');
  }

  function saveWeight(): void {
    if (!measure) return;
    const milli = parseDecimalMilli(weightText);
    if (!(Number.isInteger(milli) && milli > 0 && milli <= MAX_MEASURE_GRAMS * 1000)) {
      setWeightError(`O peso de 1 ${measure.label} deve ser maior que zero e de no máximo 10.000 g.`);
      setWeightStatus('');
      return;
    }
    const grams = milli / 1000;
    setWeightError(null);
    setLocalGrams((g) => ({ ...g, [measure.id]: grams }));
    setWeightStatus(`Peso salvo: ${measureLine(measure, grams)}.`);
    onSaveMeasureGrams(measure.id, grams);
  }

  function confirm(): void {
    if (!portion || gramsMilli === undefined) {
      setQuantityError('Informe uma quantidade maior que zero.');
      return;
    }
    const valid = validateConsumedQuantity(gramsMilli);
    if (!valid.ok) {
      setQuantityError('A porção deve ter no máximo 10.000 g.');
      return;
    }
    setQuantityError(null);
    onConfirm(portion);
  }

  const quantityHintId = `${ids.quantity}-dica`;
  const quantityErrorId = `${ids.quantity}-erro`;

  return (
    <div class="portion-picker" role="group" aria-labelledby={ids.title}>
      <h3 id={ids.title} class="portion-picker__title" tabIndex={-1} ref={titleRef}>
        {food.name}
      </h3>
      <p class="muted portion-picker__group">{food.group}</p>

      <div class="form__row">
        <div class="field">
          <label for={ids.unit}>Unidade de medida</label>
          <select id={ids.unit} value={unit} onChange={(e) => changeUnit((e.currentTarget as HTMLSelectElement).value)}>
            {food.measures.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            <option value={GRAMS}>gramas (g)</option>
            {food.defaultKind === 'ml' && <option value={MILLILITERS}>mililitros (ml)</option>}
          </select>
        </div>
        <div class="field">
          <label for={ids.quantity}>{quantityLabel(unit)}</label>
          <input
            id={ids.quantity}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={quantity}
            onInput={(e) => setQuantity((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => onEnter(e, confirm)}
            aria-invalid={quantityError ? true : undefined}
            aria-describedby={[quantityHintId, quantityError ? quantityErrorId : ''].filter(Boolean).join(' ')}
          />
          <p id={quantityHintId} class="field__hint">
            {measure && measureGrams !== undefined
              ? measureLine(measure, measureGrams)
              : unit === MILLILITERS
                ? 'Em mililitros. A conta usa o peso aproximado do líquido.'
                : 'Em gramas.'}
          </p>
          {quantityError && (
            <p id={quantityErrorId} role="alert" class="field__error">
              {quantityError}
            </p>
          )}
        </div>
      </div>

      {measure && (
        <div class="portion-picker__weight">
          <div class="field">
            <label for={ids.weight}>{`Peso de 1 ${measure.label} (g)`}</label>
            <input
              id={ids.weight}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={weightText}
              onInput={(e) => setWeightText((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => onEnter(e, saveWeight)}
              aria-invalid={weightError ? true : undefined}
              aria-describedby={[`${ids.weight}-dica`, weightError ? `${ids.weight}-erro` : ''].filter(Boolean).join(' ')}
            />
            <p id={`${ids.weight}-dica`} class="field__hint">
              Se a sua medida costuma pesar outro valor, ajuste aqui. Fica salvo para este alimento.
            </p>
            {weightError && (
              <p id={`${ids.weight}-erro`} role="alert" class="field__error">
                {weightError}
              </p>
            )}
          </div>
          <button type="button" class="btn" onClick={saveWeight}>
            Salvar peso
          </button>
          <p class="muted" aria-live="polite">
            {weightStatus}
          </p>
        </div>
      )}

      <p class="visually-hidden" aria-live="polite" aria-atomic="true">
        {announcedEnergy}
      </p>
      <div class="portion-picker__values">
        {nutrients && gramsMilli !== undefined ? (
          <>
            <p class="portion-picker__grams">
              {portion?.kind === 'measure' && measureGrams !== undefined
                ? `${formatMilli(quantityMilli)} × ${gramsFormat.format(measureGrams)} g = ${formatMilli(gramsMilli)} g`
                : `${formatMilli(gramsMilli)} g`}
            </p>
            <dl class="nutrition__totals">
              <div>
                <dt>Energia</dt>
                <dd>{formatKcal(nutrients.energyMilliKcal)}</dd>
              </div>
              <div>
                <dt>Proteína</dt>
                <dd>{formatGrams(nutrients.proteinMg)}</dd>
              </div>
              <div>
                <dt>Carboidrato</dt>
                <dd>{formatGrams(nutrients.carbsMg)}</dd>
              </div>
              <div>
                <dt>Gordura</dt>
                <dd>{formatGrams(nutrients.fatMg)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p class="muted">Digite a quantidade para ver as kcal e os macros desta porção.</p>
        )}
      </div>

      <div class="form__actions">
        <button type="button" class="btn btn--primary" onClick={confirm}>
          Adicionar à refeição
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
