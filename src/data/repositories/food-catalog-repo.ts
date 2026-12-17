import type { CatalogFood, Portion } from '../../domain/food-catalog';
import type { MealItem } from '../../domain/nutrition';
import type { IsoUtc } from '../../domain/types';
import type { FoodPrefRecord, RotinaDB } from '../db';

/**
 * Catálogo TACO + preferências por alimento (H16). O catálogo não é gravado no
 * banco: vem do asset sob demanda. Só o que é da pessoa (recentes, peso da
 * medida ajustado) vai para `foodPrefs`.
 */
export class FoodCatalogRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Catálogo decodificado com as medidas curadas e os ajustes da pessoa aplicados. */
  async catalog(): Promise<readonly CatalogFood[]> {
    // SCAFFOLD: substituir em T-305
    void this.db;
    throw new Error('não implementado');
  }

  async search(_query: string, _limit?: number): Promise<CatalogFood[]> {
    // SCAFFOLD: substituir em T-305
    throw new Error('não implementado');
  }

  /** "O meu ovo tem 60 g": fica salvo para aquele alimento. */
  async saveMeasureGrams(_foodRef: string, _measureId: string, _grams: number): Promise<void> {
    // SCAFFOLD: substituir em T-305
    throw new Error('não implementado');
  }

  async prefs(_foodRef: string): Promise<FoodPrefRecord | undefined> {
    // SCAFFOLD: substituir em T-305
    throw new Error('não implementado');
  }

  /**
   * Item da refeição a partir do catálogo: snapshot (nome, 100 g, per100g), gramas
   * calculadas da porção e `portionSnapshot`; atualiza recentes na MESMA transação.
   */
  async addCatalogItem(_mealRecordId: string, _food: CatalogFood, _portion: Portion, _nowUtc: IsoUtc): Promise<MealItem> {
    // SCAFFOLD: substituir em T-305
    throw new Error('não implementado');
  }
}
