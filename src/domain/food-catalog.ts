import type { Nutrients, PortionSnapshot } from './nutrition';

/**
 * Catálogo de alimentos pronto (H16): TACO 4ª ed. (NEPA/UNICAMP, 2011), valores
 * por 100 g de parte comestível. O asset compacto é gerado por
 * `scripts/build-taco.mjs` e carregado sob demanda (`src/data/food-catalog-loader.ts`).
 * Regras: "Tr" (traço) = 0; alimento sem kcal na TACO fica de fora.
 * Medidas caseiras e peso por unidade são nossos (`src/data/seed/food-measures.ts`)
 * e sempre marcados como aproximados.
 */

/** Texto exibido na tela (exigência da licença: citar a fonte). */
export const FOOD_SOURCE_LABEL = 'Fonte: TACO/NEPA-UNICAMP';
export const FOOD_SOURCE_CITATION =
  'Tabela Brasileira de Composição de Alimentos – TACO, 4ª edição revisada e ampliada. NEPA/UNICAMP, Campinas, 2011.';
/** Versão do asset: muda quando o gerador ou a regra de conversão mudar. */
export const TACO_ASSET_VERSION = 'taco4@1';
/** Prefixo dos ids dos alimentos do catálogo (`taco:3`). Alimentos próprios usam UUID. */
export const TACO_REF_PREFIX = 'taco:';

/** Formato compacto do JSON gerado (uma linha por alimento, números por 100 g). */
export interface CatalogAsset {
  version: string;
  source: string;
  license: string;
  groups: string[];
  /** Ordem: id, descrição, índice do grupo, kcal, proteína g, carboidrato g, gordura g, fibra g|null, sódio mg|null. */
  foods: Array<[number, string, number, number, number, number, number, number | null, number | null]>;
}

export type MeasureKind = 'unit' | 'g' | 'ml';

/** Medida caseira ("1 unidade ≈ 50 g", "1 colher de sopa ≈ 25 g"). */
export interface HouseholdMeasure {
  id: string;
  label: string;
  /** Peso médio de UMA medida em gramas (para ml, já convertido pela densidade). */
  grams: number;
  approximate: true;
}

export interface CatalogFood {
  /** `taco:<id>` */
  ref: string;
  tacoId: number;
  name: string;
  group: string;
  /** Inteiros escalados por 100 g (mkcal e mg), como no resto da Alimentação. */
  per100g: Required<Pick<Nutrients, 'energyMilliKcal' | 'proteinMg' | 'carbsMg' | 'fatMg'>> & Pick<Nutrients, 'fiberMg' | 'sodiumMg'>;
  /** Unidade padrão coerente: contados em unidade, líquidos em ml, o resto em g. */
  defaultKind: MeasureKind;
  measures: HouseholdMeasure[];
  /** g por ml (líquidos); 1 quando não curado. Aproximado. */
  gramsPerMl: number;
}

/** Escolha da pessoa: N medidas, ou gramas/ml digitados. */
export type Portion =
  | { kind: 'measure'; measureId: string; countMilli: number; gramsPerMeasure: number }
  | { kind: 'g'; gramsMilli: number }
  | { kind: 'ml'; mlMilli: number };

/** Decodifica o asset compacto (Tr = 0 já aplicado pelo gerador; sem kcal ⇒ fora). */
export function decodeCatalog(_asset: CatalogAsset): CatalogFood[] {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}

/** Minúsculas, sem acento, espaços colapsados ("Feijão" → "feijao"). */
export function normalizeForSearch(_text: string): string {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}

/**
 * Busca por pedaço de palavra, ignorando acento e maiúscula ("feij" acha
 * "Feijão, carioca, cozido"). Todos os termos precisam aparecer. Ordem:
 * recentes primeiro (na ordem de `recentRefs`), depois começo de palavra, depois nome.
 */
export function searchFoods(
  _foods: readonly CatalogFood[],
  _query: string,
  _recentRefs: readonly string[],
  _limit?: number,
): CatalogFood[] {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}

/** Gramas (em milésimos) da porção: 2 ovos × 60 g = 120_000. ml × densidade. */
export function portionToGramsMilli(_food: CatalogFood, _portion: Portion): number {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}

/** Nutrientes da porção pela regra half-up de `scaleHalfUp`, sempre a partir de gramas. */
export function portionNutrients(_food: CatalogFood, _portion: Portion): Nutrients {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}

/** Snapshot da medida para o item (ausente quando a porção é g/ml digitados). */
export function portionSnapshotOf(_food: CatalogFood, _portion: Portion): PortionSnapshot | undefined {
  // SCAFFOLD: substituir em T-303
  throw new Error('não implementado');
}
