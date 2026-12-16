import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import type { DietGoals, Food, MealItem, MealRecord, MealTemplate, MealType, Nutrients } from '../../domain/nutrition';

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

/**
 * Alimentação (H10). Valida com o domínio antes de gravar; itens guardam
 * snapshot e totais (half-up). Refeição + itens sempre na mesma transação.
 */
export class NutritionRepository {
  constructor(private readonly db: RotinaDB) {}

  async listFoods(): Promise<Food[]> {
    void this.db;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** Cria ou edita (editar incrementa `revision`; o diário antigo não muda). */
  async saveFood(_food: Omit<Food, 'revision' | 'createdAtUtc' | 'updatedAtUtc'> & { id?: string }, _nowUtc: IsoUtc): Promise<Food> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async archiveFood(_foodId: string, _nowUtc: IsoUtc): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async createMeal(_input: NewMealInput, _nowUtc: IsoUtc): Promise<MealRecord> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async addItem(_mealRecordId: string, _foodId: string, _consumedQuantityMilli: number): Promise<MealItem> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** Recalcula pelos snapshots do item, nunca pelo catálogo. */
  async updateItemQuantity(_itemId: string, _consumedQuantityMilli: number): Promise<MealItem> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** Remove o item sem apagar a refeição. */
  async removeItem(_itemId: string): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async deleteMeal(_mealRecordId: string): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async mealsOn(_date: LocalDate): Promise<MealWithItems[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** Totais por dia local no intervalo [from, to]; dia sem refeição não aparece. */
  async totalsBetween(_from: LocalDate, _to: LocalDate): Promise<Record<LocalDate, Nutrients>> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async saveMealAsTemplate(_mealRecordId: string, _name: string, _nowUtc: IsoUtc): Promise<MealTemplate> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async listTemplates(): Promise<MealTemplate[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** "Um toque": cria a refeição e os itens do modelo numa transação. */
  async logTemplate(_templateId: string, _occurredAtUtc: IsoUtc, _timeZoneId: TimeZoneId): Promise<MealWithItems> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  async getGoals(): Promise<DietGoals | undefined> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }

  /** Todos os campos vazios ⇒ remove as metas. */
  async saveGoals(_goals: Omit<DietGoals, 'id' | 'updatedAtUtc'>, _nowUtc: IsoUtc): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-101
  }
}
