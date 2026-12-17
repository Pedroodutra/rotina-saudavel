import type { IsoUtc, LocalDate, TimeZoneId, ValidationResult } from './types';

/**
 * Alimentação (H10). Todos os números são INTEIROS escalados (seção 4.4 do plano):
 * quantidade em milésimos da unidade-base (150 g = 150_000), energia em mili-kcal
 * (250 kcal = 250_000) e macronutrientes em mg (12,5 g = 12_500).
 * Arredondar para exibir (kcal inteiras, g com 1 casa) só na UI.
 */

export type BaseUnit = 'g' | 'ml' | 'unit';
export type MealType = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'other';

/** Valores de uma porção (por porção-base no catálogo; totais no item consumido). */
export interface Nutrients {
  energyMilliKcal: number;
  proteinMg: number;
  carbsMg: number;
  fatMg: number;
  /** Corte 3 (TACO): fibra em mg. Ausente = não informado (alimentos próprios do corte 2). */
  fiberMg?: number;
  /** Corte 3 (TACO): sódio em mg. Ausente = não informado. */
  sodiumMg?: number;
}

export interface Food {
  id: string;
  name: string;
  /** Porção-base em milésimos da unidade (100 g = 100_000; 1 unidade = 1_000). */
  baseQuantityMilli: number;
  baseUnit: BaseUnit;
  perBase: Nutrients;
  revision: number;
  createdAtUtc: IsoUtc;
  updatedAtUtc: IsoUtc;
  archivedAt?: IsoUtc;
}

/** Cópia congelada do alimento no momento do registro: editar o catálogo não muda o diário. */
export interface FoodSnapshot {
  /** Opcional: o alimento pode ser arquivado/apagado depois; o snapshot continua valendo. */
  foodId?: string;
  foodNameSnapshot: string;
  baseQuantityMilliSnapshot: number;
  baseUnitSnapshot: BaseUnit;
  perBaseSnapshot: Nutrients;
}

export interface MealRecord {
  id: string;
  mealType: MealType;
  /** Corte 3: refeição registrada a partir de um horário cadastrado (H22/H23). */
  mealScheduleId?: string;
  /** Corte 3: horários juntados nesta refeição ("Juntar com a próxima", H23). */
  mergedScheduleIds?: string[];
  /** Nome livre quando `mealType = 'other'`. */
  customName?: string;
  occurredAtUtc: IsoUtc;
  /** Dia local do registro (fixado na gravação, como nos outros fatos). */
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
  notes?: string;
  createdAtUtc: IsoUtc;
}

/**
 * Corte 3: como a quantidade foi informada (H16). O cálculo usa sempre gramas;
 * isto só guarda a medida para exibir "2 unidades × 60 g".
 */
export interface PortionSnapshot {
  measureId: string;
  measureLabel: string;
  /** Quantas medidas (em milésimos: 2 unidades = 2_000). */
  countMilli: number;
  /** Peso de UMA medida usado no cálculo, em gramas (ajustável pela pessoa). */
  gramsPerMeasure: number;
  /** true = peso médio aproximado escrito para este app. */
  approximate: boolean;
}

export interface MealItem extends FoodSnapshot {
  id: string;
  mealRecordId: string;
  consumedQuantityMilli: number;
  /** Corte 3: medida usada no registro (ausente = gramas/ml digitados). */
  portionSnapshot?: PortionSnapshot;
  /** Calculado por `itemTotals(snapshot, quantidade)` e gravado (half-up). */
  totals: Nutrients;
}

export interface MealTemplateItem extends FoodSnapshot {
  defaultQuantityMilli: number;
}

/** Modelo de refeição: os itens ficam embutidos (ver D7 do plano do corte 2). */
export interface MealTemplate {
  id: string;
  name: string;
  mealType: MealType;
  items: MealTemplateItem[];
  createdAtUtc: IsoUtc;
  updatedAtUtc: IsoUtc;
  archivedAt?: IsoUtc;
}

/** Metas manuais opcionais. O app nunca sugere valores. */
export interface DietGoals {
  id: 'current';
  dailyEnergyKcal?: number;
  dailyProteinG?: number;
  dailyCarbsG?: number;
  dailyFatG?: number;
  updatedAtUtc: IsoUtc;
}

export const ZERO_NUTRIENTS: Nutrients = { energyMilliKcal: 0, proteinMg: 0, carbsMg: 0, fatMg: 0 };

/**
 * Limites máximos de entrada (D6). Com eles, o maior produto `valorBase × Q` fica em
 * 10⁸ × 10⁷ = 10¹⁵, abaixo de `Number.MAX_SAFE_INTEGER` (≈ 9×10¹⁵): a conta inteira é exata.
 */
/** 10 kg/10 L/10.000 unidades, em milésimos. */
export const MAX_QUANTITY_MILLI = 10_000_000;
/** 100.000 kcal (em mkcal) ou 100 kg (em mg) por porção-base. */
export const MAX_NUTRIENT_PER_BASE = 100_000_000;
export const MAX_GOAL_KCAL = 50_000;
export const MAX_GOAL_GRAMS = 10_000;
export const MAX_NAME_LENGTH = 120;

const BASE_UNITS: readonly BaseUnit[] = ['g', 'ml', 'unit'];
export const MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'snack', 'dinner', 'other'];

const NUTRIENT_KEYS = ['energyMilliKcal', 'proteinMg', 'carbsMg', 'fatMg'] as const satisfies readonly (keyof Nutrients)[];

const NUTRIENT_LABELS: Record<(typeof NUTRIENT_KEYS)[number], string> = {
  energyMilliKcal: 'A energia',
  proteinMg: 'A proteína',
  carbsMg: 'O carboidrato',
  fatMg: 'A gordura',
};

function isIntInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function result(errors: string[]): ValidationResult {
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * Regra de três inteira com arredondamento half-up:
 * `floor((valorBase × Q + floor(Qbase / 2)) / Qbase)`.
 * Ex.: 250_000 mkcal por 100_000 (100 g), consumo 150_000 ⇒ 375_000.
 */
export function scaleHalfUp(valuePerBase: number, baseQuantityMilli: number, consumedQuantityMilli: number): number {
  return Math.floor((valuePerBase * consumedQuantityMilli + Math.floor(baseQuantityMilli / 2)) / baseQuantityMilli);
}

export function snapshotOf(food: Food): FoodSnapshot {
  return {
    foodId: food.id,
    foodNameSnapshot: food.name,
    baseQuantityMilliSnapshot: food.baseQuantityMilli,
    baseUnitSnapshot: food.baseUnit,
    perBaseSnapshot: { ...food.perBase },
  };
}

/** Totais do item a partir do SNAPSHOT (nunca do catálogo atual). */
export function itemTotals(snapshot: FoodSnapshot, consumedQuantityMilli: number): Nutrients {
  return scaleNutrients(snapshot.perBaseSnapshot, snapshot.baseQuantityMilliSnapshot, consumedQuantityMilli);
}

/**
 * Escala cada nutriente pela regra half-up (`scaleHalfUp`). Fibra e sódio só
 * entram quando existem na base: alimentos próprios do corte 2 continuam com 4 campos.
 */
export function scaleNutrients(base: Nutrients, baseQuantityMilli: number, consumedQuantityMilli: number): Nutrients {
  const scale = (value: number): number => scaleHalfUp(value, baseQuantityMilli, consumedQuantityMilli);
  const out: Nutrients = {
    energyMilliKcal: scale(base.energyMilliKcal),
    proteinMg: scale(base.proteinMg),
    carbsMg: scale(base.carbsMg),
    fatMg: scale(base.fatMg),
  };
  if (base.fiberMg !== undefined) out.fiberMg = scale(base.fiberMg);
  if (base.sodiumMg !== undefined) out.sodiumMg = scale(base.sodiumMg);
  return out;
}

function addNutrients(a: Nutrients, b: Nutrients): Nutrients {
  return {
    energyMilliKcal: a.energyMilliKcal + b.energyMilliKcal,
    proteinMg: a.proteinMg + b.proteinMg,
    carbsMg: a.carbsMg + b.carbsMg,
    fatMg: a.fatMg + b.fatMg,
  };
}

export function sumNutrients(items: ReadonlyArray<{ totals: Nutrients }>): Nutrients {
  return items.reduce<Nutrients>((acc, item) => addNutrients(acc, item.totals), { ...ZERO_NUTRIENTS });
}

/** Totais da ingestão informada agrupados por dia local. Dias sem refeição não aparecem. */
export function totalsByDate(meals: readonly MealRecord[], items: readonly MealItem[]): Record<LocalDate, Nutrients> {
  const dateByMeal = new Map(meals.map((meal) => [meal.id, meal.localDate]));
  const totals: Record<LocalDate, Nutrients> = {};
  for (const meal of meals) totals[meal.localDate] ??= { ...ZERO_NUTRIENTS };
  for (const item of items) {
    const date = dateByMeal.get(item.mealRecordId);
    if (date === undefined) continue;
    totals[date] = addNutrients(totals[date] ?? ZERO_NUTRIENTS, item.totals);
  }
  return totals;
}

/** Nome obrigatório (sem só espaços) e com tamanho limitado. */
export function validateName(name: string, label: string): string[] {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') return [`${label} é obrigatório.`];
  if (trimmed.length > MAX_NAME_LENGTH) return [`${label} deve ter no máximo ${MAX_NAME_LENGTH} caracteres.`];
  return [];
}

export function validateFood(food: Food): ValidationResult {
  const errors = validateName(food.name, 'O nome do alimento');
  if (!BASE_UNITS.includes(food.baseUnit)) errors.push('A unidade deve ser g, ml ou unidade.');
  if (!isIntInRange(food.baseQuantityMilli, 1, MAX_QUANTITY_MILLI)) {
    errors.push('A porção-base deve ser um número inteiro maior que zero e de no máximo 10.000 (g, ml ou unidades).');
  }
  for (const key of NUTRIENT_KEYS) {
    if (!isIntInRange(food.perBase[key], 0, MAX_NUTRIENT_PER_BASE)) {
      errors.push(`${NUTRIENT_LABELS[key]} por porção deve ser um número inteiro, sem valor negativo e dentro do limite.`);
    }
  }
  return result(errors);
}

export function validateConsumedQuantity(quantityMilli: number): ValidationResult {
  return isIntInRange(quantityMilli, 1, MAX_QUANTITY_MILLI)
    ? { ok: true }
    : { ok: false, errors: ['A quantidade deve ser um número inteiro maior que zero e de no máximo 10.000 (g, ml ou unidades).'] };
}

export function validateDietGoals(goals: DietGoals): ValidationResult {
  const errors: string[] = [];
  const check = (value: number | undefined, max: number, message: string): void => {
    if (value !== undefined && !isIntInRange(value, 1, max)) errors.push(message);
  };
  check(goals.dailyEnergyKcal, MAX_GOAL_KCAL, `A meta de kcal deve ser um número inteiro entre 1 e ${MAX_GOAL_KCAL}.`);
  check(goals.dailyProteinG, MAX_GOAL_GRAMS, `A meta de proteína deve ser um número inteiro entre 1 e ${MAX_GOAL_GRAMS} g.`);
  check(goals.dailyCarbsG, MAX_GOAL_GRAMS, `A meta de carboidrato deve ser um número inteiro entre 1 e ${MAX_GOAL_GRAMS} g.`);
  check(goals.dailyFatG, MAX_GOAL_GRAMS, `A meta de gordura deve ser um número inteiro entre 1 e ${MAX_GOAL_GRAMS} g.`);
  return result(errors);
}

/** Para exibir: mili-kcal → kcal inteiras (half-up). */
export function toDisplayKcal(milliKcal: number): number {
  return scaleHalfUp(milliKcal, 1_000, 1);
}
