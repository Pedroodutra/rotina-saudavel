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
  /** Nome livre quando `mealType = 'other'`. */
  customName?: string;
  occurredAtUtc: IsoUtc;
  /** Dia local do registro (fixado na gravação, como nos outros fatos). */
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
  notes?: string;
  createdAtUtc: IsoUtc;
}

export interface MealItem extends FoodSnapshot {
  id: string;
  mealRecordId: string;
  consumedQuantityMilli: number;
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
 * Regra de três inteira com arredondamento half-up:
 * `floor((valorBase × Q + floor(Qbase / 2)) / Qbase)`.
 * Ex.: 250_000 mkcal por 100_000 (100 g), consumo 150_000 ⇒ 375_000.
 */
export function scaleHalfUp(_valuePerBase: number, _baseQuantityMilli: number, _consumedQuantityMilli: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

export function snapshotOf(_food: Food): FoodSnapshot {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

/** Totais do item a partir do SNAPSHOT (nunca do catálogo atual). */
export function itemTotals(_snapshot: FoodSnapshot, _consumedQuantityMilli: number): Nutrients {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

export function sumNutrients(_items: ReadonlyArray<{ totals: Nutrients }>): Nutrients {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

/** Totais da ingestão informada agrupados por dia local. Dias sem refeição não aparecem. */
export function totalsByDate(
  _meals: readonly MealRecord[],
  _items: readonly MealItem[],
): Record<LocalDate, Nutrients> {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

export function validateFood(_food: Food): ValidationResult {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

export function validateConsumedQuantity(_quantityMilli: number): ValidationResult {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

export function validateDietGoals(_goals: DietGoals): ValidationResult {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}

/** Para exibir: mili-kcal → kcal inteiras (half-up). */
export function toDisplayKcal(_milliKcal: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
}
