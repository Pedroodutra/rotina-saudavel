import {
  portionSnapshotOf,
  portionToGramsMilli,
  searchFoods,
  type CatalogFood,
  type HouseholdMeasure,
  type Portion,
} from '../../domain/food-catalog';
import { itemTotals, validateConsumedQuantity, type FoodSnapshot, type MealItem } from '../../domain/nutrition';
import type { IsoUtc } from '../../domain/types';
import type { FoodPrefRecord, RotinaDB } from '../db';
import { loadFoodCatalog } from '../food-catalog-loader';
import { FOOD_MEASURES, GROUP_DEFAULTS, type FoodMeasureSpec } from '../seed/food-measures';

/** Base dos valores do catálogo: 100 g, em milésimos de grama. */
const PER_100G_MILLI = 100_000;

/** Último recurso para um grupo sem padrão curado: gramas, com a colher de sopa. */
const FALLBACK_SPEC: FoodMeasureSpec = {
  defaultKind: 'g',
  measures: [{ id: 'colher-sopa', label: 'colher de sopa', grams: 20, approximate: true }],
};

function specOf(food: CatalogFood): FoodMeasureSpec {
  return FOOD_MEASURES[food.tacoId] ?? GROUP_DEFAULTS[food.group] ?? FALLBACK_SPEC;
}

function withMeasures(food: CatalogFood): CatalogFood {
  const spec = specOf(food);
  return {
    ...food,
    defaultKind: spec.defaultKind,
    measures: spec.measures.map((m) => ({ ...m })),
    gramsPerMl: spec.gramsPerMl ?? 1,
  };
}

/** Catálogo com as medidas curadas, calculado uma vez sobre o asset memorizado. */
let curated: Promise<readonly CatalogFood[]> | undefined;

function curatedCatalog(): Promise<readonly CatalogFood[]> {
  curated ??= loadFoodCatalog().then(
    (foods) => foods.map(withMeasures),
    (error: unknown) => {
      curated = undefined;
      throw error;
    },
  );
  return curated;
}

/** Aplica os pesos ajustados pela pessoa; sem ajuste, devolve o próprio alimento. */
function withOverrides(food: CatalogFood, pref: FoodPrefRecord | undefined): CatalogFood {
  const overrides = pref?.measureGramsOverride;
  if (!overrides) return food;
  const measures = food.measures.map((m): HouseholdMeasure => {
    const grams = overrides[m.id];
    return grams === undefined ? m : { ...m, grams };
  });
  return { ...food, measures };
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function assertValidPortion(food: CatalogFood, portion: Portion): number {
  if (portion.kind === 'measure') {
    if (!food.measures.some((m) => m.id === portion.measureId)) {
      throw new Error(`Medida "${portion.measureId}" não existe para "${food.name}".`);
    }
    if (!isPositiveFinite(portion.countMilli) || !isPositiveFinite(portion.gramsPerMeasure)) {
      throw new Error('A quantidade e o peso da medida devem ser maiores que zero.');
    }
  }
  const gramsMilli = portionToGramsMilli(food, portion);
  const valid = validateConsumedQuantity(gramsMilli);
  if (!valid.ok) throw new Error(valid.errors.join(' '));
  return gramsMilli;
}

/** Snapshot de um alimento TACO, sempre por 100 g (também usado nos itens planejados dos horários). */
export function catalogSnapshot(food: CatalogFood): FoodSnapshot {
  return {
    foodId: food.ref,
    foodNameSnapshot: food.name,
    baseQuantityMilliSnapshot: PER_100G_MILLI,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: { ...food.per100g },
  };
}

/** Recente atualizado: instante, contagem e a última medida (g/ml digitados limpam a medida). */
function usedPref(previous: FoodPrefRecord | undefined, foodRef: string, portion: Portion, nowUtc: IsoUtc): FoodPrefRecord {
  const { lastMeasureId: _previousMeasure, ...rest } = previous ?? { foodRef, useCount: 0 };
  const pref: FoodPrefRecord = { ...rest, foodRef, lastUsedAtUtc: nowUtc, useCount: rest.useCount + 1 };
  if (portion.kind === 'measure') pref.lastMeasureId = portion.measureId;
  return pref;
}

/**
 * Catálogo TACO + preferências por alimento (H16). O catálogo não é gravado no
 * banco: vem do asset sob demanda. Só o que é da pessoa (recentes, peso da
 * medida ajustado) vai para `foodPrefs`.
 */
export class FoodCatalogRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Catálogo decodificado com as medidas curadas e os ajustes da pessoa aplicados. */
  async catalog(): Promise<readonly CatalogFood[]> {
    const [foods, prefs] = await Promise.all([curatedCatalog(), this.db.foodPrefs.toArray()]);
    const byRef = new Map(prefs.map((p) => [p.foodRef, p]));
    return foods.map((food) => withOverrides(food, byRef.get(food.ref)));
  }

  /** Busca do domínio, com os usados recentemente (do mais novo ao mais velho) primeiro. */
  async search(query: string, limit?: number): Promise<CatalogFood[]> {
    const [foods, recent] = await Promise.all([this.catalog(), this.recentRefs()]);
    return searchFoods(foods, query, recent, limit);
  }

  /**
   * Alimentos que já entraram numa refeição, do mais novo ao mais velho. Ajuste de
   * peso sem uso não tem `lastUsedAtUtc` e fica fora do índice, logo fora da lista.
   */
  async recentRefs(): Promise<string[]> {
    return this.db.foodPrefs.orderBy('lastUsedAtUtc').reverse().primaryKeys();
  }

  /** "O meu ovo tem 60 g": fica salvo para aquele alimento. */
  async saveMeasureGrams(foodRef: string, measureId: string, grams: number): Promise<void> {
    if (!isPositiveFinite(grams)) throw new Error('O peso da medida deve ser maior que zero.');
    const food = (await curatedCatalog()).find((f) => f.ref === foodRef);
    if (!food) throw new Error(`Alimento "${foodRef}" fora do catálogo.`);
    if (!food.measures.some((m) => m.id === measureId)) {
      throw new Error(`Medida "${measureId}" não existe para "${food.name}".`);
    }
    await this.db.transaction('rw', this.db.foodPrefs, async () => {
      const previous = await this.db.foodPrefs.get(foodRef);
      const pref: FoodPrefRecord = previous ?? { foodRef, useCount: 0 };
      await this.db.foodPrefs.put({
        ...pref,
        measureGramsOverride: { ...pref.measureGramsOverride, [measureId]: grams },
      });
    });
  }

  async prefs(foodRef: string): Promise<FoodPrefRecord | undefined> {
    return this.db.foodPrefs.get(foodRef);
  }

  /**
   * Item da refeição a partir do catálogo: snapshot (nome, 100 g, per100g), gramas
   * calculadas da porção e `portionSnapshot`; atualiza recentes na MESMA transação.
   */
  async addCatalogItem(mealRecordId: string, food: CatalogFood, portion: Portion, nowUtc: IsoUtc): Promise<MealItem> {
    const gramsMilli = assertValidPortion(food, portion);
    const snapshot = catalogSnapshot(food);
    const item: MealItem = {
      ...snapshot,
      id: crypto.randomUUID(),
      mealRecordId,
      consumedQuantityMilli: gramsMilli,
      totals: itemTotals(snapshot, gramsMilli),
    };
    const portionSnapshot = portionSnapshotOf(food, portion);
    if (portionSnapshot) item.portionSnapshot = portionSnapshot;

    return this.db.transaction('rw', this.db.mealRecords, this.db.mealItems, this.db.foodPrefs, async () => {
      const meal = await this.db.mealRecords.get(mealRecordId);
      if (!meal) throw new Error('Refeição não encontrada.');
      await this.db.mealItems.add(item);
      const previous = await this.db.foodPrefs.get(food.ref);
      await this.db.foodPrefs.put(usedPref(previous, food.ref, portion, nowUtc));
      return item;
    });
  }
}
