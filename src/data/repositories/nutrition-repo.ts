import type { NutritionDayRecord, RotinaDB } from '../db';
import { assertTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, TimeZoneId, ValidationResult } from '../../domain/types';
import {
  MEAL_TYPES,
  itemTotals,
  snapshotOf,
  totalsByDate,
  validateConsumedQuantity,
  validateDietGoals,
  validateFood,
  validateName,
  type DietGoals,
  type Food,
  type FoodSnapshot,
  type MealItem,
  type MealRecord,
  type MealTemplate,
  type MealTemplateItem,
  type MealType,
  type Nutrients,
} from '../../domain/nutrition';

export interface MealWithItems {
  meal: MealRecord;
  items: MealItem[];
}

export interface NewMealInput {
  mealType: MealType;
  customName?: string;
  occurredAtUtc: IsoUtc;
  timeZoneId: TimeZoneId;
  notes?: string;
}

const GOALS_ID: DietGoals['id'] = 'current';

function assertValid(result: ValidationResult): void {
  if (!result.ok) throw new Error(result.errors.join(' '));
}

function assertLocalDate(date: LocalDate): void {
  if (!isLocalDate(date)) throw new Error(`Data inválida: "${date}" (use AAAA-MM-DD).`);
}

function assertInstant(utc: IsoUtc): void {
  if (typeof utc !== 'string' || Number.isNaN(Date.parse(utc))) throw new Error(`Instante inválido: "${utc}".`);
}

/** Copia só os campos do snapshot (sem `foodId` quando ausente: `exactOptionalPropertyTypes`). */
function copySnapshot(source: FoodSnapshot): FoodSnapshot {
  const snapshot: FoodSnapshot = {
    foodNameSnapshot: source.foodNameSnapshot,
    baseQuantityMilliSnapshot: source.baseQuantityMilliSnapshot,
    baseUnitSnapshot: source.baseUnitSnapshot,
    perBaseSnapshot: { ...source.perBaseSnapshot },
  };
  if (source.foodId !== undefined) snapshot.foodId = source.foodId;
  return snapshot;
}

function newItem(mealRecordId: string, snapshot: FoodSnapshot, consumedQuantityMilli: number): MealItem {
  return {
    ...copySnapshot(snapshot),
    id: crypto.randomUUID(),
    mealRecordId,
    consumedQuantityMilli,
    totals: itemTotals(snapshot, consumedQuantityMilli),
  };
}

/** Monta a refeição validada (dia local fixado a partir do instante e do fuso). */
function buildMeal(input: NewMealInput, nowUtc: IsoUtc): MealRecord {
  if (!MEAL_TYPES.includes(input.mealType)) throw new Error(`Tipo de refeição desconhecido: "${input.mealType}".`);
  assertInstant(input.occurredAtUtc);
  assertTimeZone(input.timeZoneId);
  const meal: MealRecord = {
    id: crypto.randomUUID(),
    mealType: input.mealType,
    occurredAtUtc: input.occurredAtUtc,
    localDate: utcToLocalDate(input.occurredAtUtc, input.timeZoneId),
    timeZoneId: input.timeZoneId,
    createdAtUtc: nowUtc,
  };
  if (input.mealType === 'other') {
    const errors = validateName(input.customName ?? '', 'O nome da refeição');
    if (errors.length > 0) throw new Error(errors.join(' '));
    meal.customName = (input.customName ?? '').trim();
  }
  const notes = input.notes?.trim();
  if (notes) meal.notes = notes;
  return meal;
}

/**
 * Alimentação (H10). Valida com o domínio antes de gravar; itens guardam
 * snapshot e totais (half-up). Refeição + itens sempre na mesma transação.
 */
export class NutritionRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Alimentos ativos (sem os arquivados), por nome. */
  async listFoods(): Promise<Food[]> {
    const foods = await this.db.foods.orderBy('name').toArray();
    return foods.filter((food) => food.archivedAt === undefined);
  }

  /** Cria ou edita (editar incrementa `revision`; o diário antigo não muda). */
  async saveFood(food: Omit<Food, 'revision' | 'createdAtUtc' | 'updatedAtUtc'> & { id?: string }, nowUtc: IsoUtc): Promise<Food> {
    const { archivedAt: _archivedAt, ...fields } = food;
    const candidate: Food = {
      ...fields,
      id: food.id ?? crypto.randomUUID(),
      name: food.name.trim(),
      perBase: { ...food.perBase },
      revision: 1,
      createdAtUtc: nowUtc,
      updatedAtUtc: nowUtc,
    };
    assertValid(validateFood(candidate));

    return this.db.transaction('rw', this.db.foods, async () => {
      const existing = await this.db.foods.get(candidate.id);
      const record: Food = existing
        ? { ...candidate, revision: existing.revision + 1, createdAtUtc: existing.createdAtUtc }
        : candidate;
      // Editar não desarquiva: o arquivamento só muda por `archiveFood`.
      if (existing?.archivedAt !== undefined) record.archivedAt = existing.archivedAt;
      await this.db.foods.put(record);
      return record;
    });
  }

  async archiveFood(foodId: string, nowUtc: IsoUtc): Promise<void> {
    await this.db.transaction('rw', this.db.foods, async () => {
      const food = await this.db.foods.get(foodId);
      if (!food) throw new Error('Alimento não encontrado.');
      if (food.archivedAt === undefined) await this.db.foods.update(foodId, { archivedAt: nowUtc });
    });
  }

  async createMeal(input: NewMealInput, nowUtc: IsoUtc): Promise<MealRecord> {
    const meal = buildMeal(input, nowUtc);
    await this.db.mealRecords.add(meal);
    return meal;
  }

  async addItem(mealRecordId: string, foodId: string, consumedQuantityMilli: number): Promise<MealItem> {
    assertValid(validateConsumedQuantity(consumedQuantityMilli));
    return this.db.transaction('rw', this.db.mealRecords, this.db.foods, this.db.mealItems, async () => {
      const meal = await this.db.mealRecords.get(mealRecordId);
      if (!meal) throw new Error('Refeição não encontrada.');
      const food = await this.db.foods.get(foodId);
      if (!food || food.archivedAt !== undefined) throw new Error('Alimento não encontrado.');
      const item = newItem(mealRecordId, snapshotOf(food), consumedQuantityMilli);
      await this.db.mealItems.add(item);
      return item;
    });
  }

  /** Recalcula pelos snapshots do item, nunca pelo catálogo. */
  async updateItemQuantity(itemId: string, consumedQuantityMilli: number): Promise<MealItem> {
    assertValid(validateConsumedQuantity(consumedQuantityMilli));
    return this.db.transaction('rw', this.db.mealItems, async () => {
      const item = await this.db.mealItems.get(itemId);
      if (!item) throw new Error('Item não encontrado.');
      const updated: MealItem = { ...item, consumedQuantityMilli, totals: itemTotals(item, consumedQuantityMilli) };
      await this.db.mealItems.put(updated);
      return updated;
    });
  }

  /** Remove o item sem apagar a refeição. */
  async removeItem(itemId: string): Promise<void> {
    await this.db.mealItems.delete(itemId);
  }

  async deleteMeal(mealRecordId: string): Promise<void> {
    await this.db.transaction('rw', this.db.mealRecords, this.db.mealItems, async () => {
      await this.db.mealItems.where('mealRecordId').equals(mealRecordId).delete();
      await this.db.mealRecords.delete(mealRecordId);
    });
  }

  /** Refeições do dia local, em ordem cronológica, cada uma com seus itens. */
  async mealsOn(date: LocalDate): Promise<MealWithItems[]> {
    assertLocalDate(date);
    return this.db.transaction('r', this.db.mealRecords, this.db.mealItems, async () => {
      const meals = await this.db.mealRecords.where('localDate').equals(date).sortBy('occurredAtUtc');
      const items = await this.itemsOf(meals);
      return meals.map((meal) => ({ meal, items: items.filter((item) => item.mealRecordId === meal.id) }));
    });
  }

  /** Totais por dia local no intervalo [from, to]; dia sem refeição não aparece. */
  async totalsBetween(from: LocalDate, to: LocalDate): Promise<Record<LocalDate, Nutrients>> {
    assertLocalDate(from);
    assertLocalDate(to);
    if (from > to) return {};
    return this.db.transaction('r', this.db.mealRecords, this.db.mealItems, async () => {
      const meals = await this.db.mealRecords.where('localDate').between(from, to, true, true).toArray();
      return totalsByDate(meals, await this.itemsOf(meals));
    });
  }

  async saveMealAsTemplate(mealRecordId: string, name: string, nowUtc: IsoUtc): Promise<MealTemplate> {
    const nameErrors = validateName(name, 'O nome do modelo');
    if (nameErrors.length > 0) throw new Error(nameErrors.join(' '));

    return this.db.transaction('rw', this.db.mealRecords, this.db.mealItems, this.db.mealTemplates, async () => {
      const meal = await this.db.mealRecords.get(mealRecordId);
      if (!meal) throw new Error('Refeição não encontrada.');
      const items = await this.db.mealItems.where('mealRecordId').equals(mealRecordId).toArray();
      if (items.length === 0) throw new Error('A refeição não tem itens para salvar como modelo.');
      const template: MealTemplate = {
        id: crypto.randomUUID(),
        name: name.trim(),
        mealType: meal.mealType,
        items: items.map((item): MealTemplateItem => ({ ...copySnapshot(item), defaultQuantityMilli: item.consumedQuantityMilli })),
        createdAtUtc: nowUtc,
        updatedAtUtc: nowUtc,
      };
      await this.db.mealTemplates.add(template);
      return template;
    });
  }

  /** Modelos ativos (sem os arquivados), por nome. */
  async listTemplates(): Promise<MealTemplate[]> {
    const templates = await this.db.mealTemplates.toArray();
    return templates
      .filter((template) => template.archivedAt === undefined)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  /** "Um toque": cria a refeição e os itens do modelo numa transação. */
  async logTemplate(templateId: string, occurredAtUtc: IsoUtc, timeZoneId: TimeZoneId): Promise<MealWithItems> {
    assertInstant(occurredAtUtc);
    assertTimeZone(timeZoneId);
    const nowUtc = new Date().toISOString();

    return this.db.transaction('rw', this.db.mealTemplates, this.db.mealRecords, this.db.mealItems, async () => {
      const template = await this.db.mealTemplates.get(templateId);
      if (!template || template.archivedAt !== undefined) throw new Error('Modelo não encontrado.');
      const input: NewMealInput = { mealType: template.mealType, occurredAtUtc, timeZoneId };
      // Modelo de nome livre: o nome do modelo vira o nome da refeição.
      if (template.mealType === 'other') input.customName = template.name;
      const meal = buildMeal(input, nowUtc);
      const items = template.items.map((templateItem) => newItem(meal.id, templateItem, templateItem.defaultQuantityMilli));
      await this.db.mealRecords.add(meal);
      await this.db.mealItems.bulkAdd(items);
      return { meal, items };
    });
  }

  async getGoals(): Promise<DietGoals | undefined> {
    return this.db.dietGoals.get(GOALS_ID);
  }

  /** Todos os campos vazios ⇒ remove as metas. */
  async saveGoals(goals: Omit<DietGoals, 'id' | 'updatedAtUtc'>, nowUtc: IsoUtc): Promise<void> {
    const record: DietGoals = { id: GOALS_ID, updatedAtUtc: nowUtc };
    if (goals.dailyEnergyKcal !== undefined) record.dailyEnergyKcal = goals.dailyEnergyKcal;
    if (goals.dailyProteinG !== undefined) record.dailyProteinG = goals.dailyProteinG;
    if (goals.dailyCarbsG !== undefined) record.dailyCarbsG = goals.dailyCarbsG;
    if (goals.dailyFatG !== undefined) record.dailyFatG = goals.dailyFatG;
    assertValid(validateDietGoals(record));

    const empty =
      record.dailyEnergyKcal === undefined &&
      record.dailyProteinG === undefined &&
      record.dailyCarbsG === undefined &&
      record.dailyFatG === undefined;
    if (empty) await this.db.dietGoals.delete(GOALS_ID);
    else await this.db.dietGoals.put(record);
  }

  /**
   * Marca (ou desmarca) o dia como "alimentação completa" (D-E3). Desmarcar grava
   * `complete: false`, que também é uma informação explícita; um registro por dia.
   */
  async markDayComplete(date: LocalDate, complete: boolean, nowUtc: IsoUtc = new Date().toISOString()): Promise<void> {
    assertLocalDate(date);
    assertInstant(nowUtc);
    const record: NutritionDayRecord = { localDate: date, complete, markedAtUtc: nowUtc };
    await this.db.nutritionDays.put(record);
  }

  /** Dias marcados como completos em [from, to], em ordem crescente. */
  async completeDays(from: LocalDate, to: LocalDate): Promise<LocalDate[]> {
    assertLocalDate(from);
    assertLocalDate(to);
    if (from > to) return [];
    const records = await this.db.nutritionDays.where('localDate').between(from, to, true, true).toArray();
    return records.filter((record) => record.complete).map((record) => record.localDate);
  }

  private async itemsOf(meals: readonly MealRecord[]): Promise<MealItem[]> {
    if (meals.length === 0) return [];
    return this.db.mealItems.where('mealRecordId').anyOf(meals.map((meal) => meal.id)).toArray();
  }
}
