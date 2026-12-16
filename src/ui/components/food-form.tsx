import { useState } from 'preact/hooks';
import { scaleHalfUp, toDisplayKcal, validateFood, type BaseUnit, type Food } from '../../domain/nutrition';

/**
 * Formulário de cadastro de alimento (H10) e os conversores de número usados pela
 * tela de Alimentação. A pessoa digita decimais com vírgula ou ponto; o domínio só
 * recebe inteiros escalados (milésimos da unidade, mili-kcal e mg).
 */

export type NewFood = Omit<Food, 'revision' | 'createdAtUtc' | 'updatedAtUtc'>;

export const UNIT_LABELS: Record<BaseUnit, string> = { g: 'g', ml: 'ml', unit: 'unidade' };
const UNIT_SHORT: Record<BaseUnit, string> = { g: 'g', ml: 'ml', unit: 'un.' };

/**
 * "95,5" ou "95.5" → 95_500 (milésimos). Aceita até 3 casas e sinal negativo
 * (o domínio é quem recusa o negativo, com a mensagem certa). Inválido ⇒ NaN.
 */
export function parseDecimalMilli(text: string): number {
  const match = /^(-?)(\d+)(?:[.,](\d{1,3}))?$/.exec(text.trim());
  if (!match) return Number.NaN;
  const [, sign, whole = '', fraction = ''] = match;
  const value = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return sign === '-' ? -value : value;
}

/** 150_000 → "150"; 80_500 → "80,5" (sem zeros à direita). */
export function formatMilli(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const fraction = String(milli % 1000).padStart(3, '0').replace(/0+$/, '');
  return fraction === '' ? String(whole) : `${whole},${fraction}`;
}

const integerFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** mili-kcal → "50 kcal" (inteiro, half-up). */
export function formatKcal(milliKcal: number): string {
  return `${integerFormat.format(toDisplayKcal(milliKcal))} kcal`;
}

/** mg → "3,8 g" (1 casa, half-up, vírgula). */
export function formatGrams(mg: number): string {
  const tenths = scaleHalfUp(mg, 100, 1);
  return `${integerFormat.format(Math.floor(tenths / 10))},${tenths % 10} g`;
}

/** Quantidade consumida com a unidade, ex.: "150 g", "2 un.". */
export function formatQuantity(milli: number, unit: BaseUnit): string {
  return `${formatMilli(milli)} ${UNIT_SHORT[unit]}`;
}

type Field = 'name' | 'base' | 'unit' | 'energy' | 'protein' | 'carbs' | 'fat';

interface FormState {
  name: string;
  base: string;
  unit: BaseUnit;
  energy: string;
  protein: string;
  carbs: string;
  fat: string;
}

const EMPTY: FormState = { name: '', base: '', unit: 'g', energy: '', protein: '', carbs: '', fat: '' };

/** Liga cada mensagem do domínio ao campo correspondente (erro ao lado do campo). */
const FIELD_OF_MESSAGE: ReadonlyArray<[RegExp, Field]> = [
  [/nome/i, 'name'],
  [/porção-base/i, 'base'],
  [/unidade deve/i, 'unit'],
  [/energia/i, 'energy'],
  [/proteína/i, 'protein'],
  [/carboidrato/i, 'carbs'],
  [/gordura/i, 'fat'],
];

function toFood(form: FormState): NewFood {
  return {
    id: crypto.randomUUID(),
    name: form.name.trim(),
    baseQuantityMilli: parseDecimalMilli(form.base),
    baseUnit: form.unit,
    perBase: {
      energyMilliKcal: parseDecimalMilli(form.energy),
      proteinMg: parseDecimalMilli(form.protein),
      carbsMg: parseDecimalMilli(form.carbs),
      fatMg: parseDecimalMilli(form.fat),
    },
  };
}

function fieldErrors(food: NewFood): Partial<Record<Field, string>> {
  const result = validateFood({ ...food, revision: 1, createdAtUtc: '', updatedAtUtc: '' });
  if (result.ok) return {};
  const errors: Partial<Record<Field, string>> = {};
  for (const message of result.errors) {
    const field = FIELD_OF_MESSAGE.find(([pattern]) => pattern.test(message))?.[1] ?? 'name';
    errors[field] ??= message;
  }
  return errors;
}

interface FoodFormProps {
  /** Grava o alimento; se lançar, o formulário mostra um erro e mantém o que foi digitado. */
  onSave: (food: NewFood) => Promise<void>;
}

const NUMBER_FIELDS: ReadonlyArray<{ field: 'energy' | 'protein' | 'carbs' | 'fat'; label: string }> = [
  { field: 'energy', label: 'kcal por porção' },
  { field: 'protein', label: 'Proteína por porção (g)' },
  { field: 'carbs', label: 'Carboidrato por porção (g)' },
  { field: 'fat', label: 'Gordura por porção (g)' },
];

export function FoodForm({ onSave }: FoodFormProps) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (field: Field) => (e: Event) => {
    const value = (e.currentTarget as HTMLInputElement).value;
    setForm((current) => ({ ...current, [field]: value }));
  };

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const food = toFood(form);
    const found = fieldErrors(food);
    setErrors(found);
    setSaveError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      await onSave(food);
      setForm(EMPTY);
    } catch {
      setSaveError('Não foi possível salvar o alimento. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const describedBy = (field: Field, hint?: string) =>
    [hint, errors[field] ? `alimento-${field}-erro` : undefined].filter(Boolean).join(' ') || undefined;

  const error = (field: Field) =>
    errors[field] && (
      <p id={`alimento-${field}-erro`} role="alert" class="field__error">
        {errors[field]}
      </p>
    );

  return (
    <form class="form" onSubmit={submit} noValidate>
      <div class="field">
        <label for="alimento-nome">Nome do alimento</label>
        <input
          id="alimento-nome"
          type="text"
          autoComplete="off"
          maxLength={120}
          value={form.name}
          onInput={set('name')}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy('name')}
        />
        {error('name')}
      </div>

      <div class="form__row">
        <div class="field">
          <label for="alimento-porcao">Porção-base</label>
          <input
            id="alimento-porcao"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={form.base}
            onInput={set('base')}
            aria-invalid={errors.base ? true : undefined}
            aria-describedby={describedBy('base', 'alimento-porcao-dica')}
          />
          <p id="alimento-porcao-dica" class="field__hint">
            A quantidade a que os valores abaixo se referem, como no rótulo.
          </p>
          {error('base')}
        </div>
        <div class="field">
          <label for="alimento-unidade">Unidade</label>
          <select
            id="alimento-unidade"
            value={form.unit}
            onChange={set('unit')}
            aria-invalid={errors.unit ? true : undefined}
            aria-describedby={describedBy('unit')}
          >
            {(Object.keys(UNIT_LABELS) as BaseUnit[]).map((unit) => (
              <option key={unit} value={unit}>
                {UNIT_LABELS[unit]}
              </option>
            ))}
          </select>
          {error('unit')}
        </div>
      </div>

      <div class="nutrition__grid">
        {NUMBER_FIELDS.map(({ field, label }) => (
          <div class="field" key={field}>
            <label for={`alimento-${field}`}>{label}</label>
            <input
              id={`alimento-${field}`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={form[field]}
              onInput={set(field)}
              aria-invalid={errors[field] ? true : undefined}
              aria-describedby={describedBy(field)}
            />
            {error(field)}
          </div>
        ))}
      </div>

      {saveError && (
        <p role="alert" class="notice">
          {saveError}
        </p>
      )}

      <div class="form__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar alimento
        </button>
      </div>
    </form>
  );
}
