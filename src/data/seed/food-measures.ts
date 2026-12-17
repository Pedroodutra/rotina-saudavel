import type { HouseholdMeasure, MeasureKind } from '../../domain/food-catalog';

/**
 * Medidas caseiras e peso por unidade, curados para este app (H16). São médias
 * aproximadas e aparecem como "aproximado". Chave = id TACO; o que não tiver
 * entrada usa o padrão do grupo (`GROUP_DEFAULTS`).
 */
export interface FoodMeasureSpec {
  defaultKind: MeasureKind;
  measures: HouseholdMeasure[];
  /** g por ml, só para líquidos (padrão 1). */
  gramsPerMl?: number;
}

// SCAFFOLD: substituir em T-304
export const FOOD_MEASURES: Readonly<Record<number, FoodMeasureSpec>> = {};

// SCAFFOLD: substituir em T-304
export const GROUP_DEFAULTS: Readonly<Record<string, FoodMeasureSpec>> = {};
