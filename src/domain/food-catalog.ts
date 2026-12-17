import { scaleNutrients, type Nutrients, type PortionSnapshot } from './nutrition';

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

/** Base dos valores do catálogo: 100 g, em milésimos de grama. */
const PER_100G_MILLI = 100_000;

/** Número decimal do asset → inteiro escalado (×1000), sem erro de ponto flutuante. */
function toMilli(value: number): number {
  return Math.round(value * 1000);
}

/** Decodifica o asset compacto (Tr = 0 já aplicado pelo gerador; sem kcal ⇒ fora). */
export function decodeCatalog(asset: CatalogAsset): CatalogFood[] {
  return asset.foods.map(([tacoId, name, groupIndex, kcal, proteinG, carbsG, fatG, fiberG, sodiumMg]) => {
    const per100g: CatalogFood['per100g'] = {
      energyMilliKcal: toMilli(kcal),
      proteinMg: toMilli(proteinG),
      carbsMg: toMilli(carbsG),
      fatMg: toMilli(fatG),
    };
    if (fiberG !== null) per100g.fiberMg = toMilli(fiberG);
    if (sodiumMg !== null) per100g.sodiumMg = Math.round(sodiumMg);
    return {
      ref: `${TACO_REF_PREFIX}${tacoId}`,
      tacoId,
      name,
      group: asset.groups[groupIndex] ?? '',
      per100g,
      defaultKind: 'g',
      measures: [],
      gramsPerMl: 1,
    };
  });
}

/** Minúsculas, sem acento, espaços colapsados ("Feijão" → "feijao"). */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Quantos termos aparecem no começo de uma palavra do nome normalizado. */
function wordStartHits(name: string, terms: readonly string[]): number {
  const words = name.split(/[^a-z0-9]+/).filter((w) => w.length > 0);
  return terms.filter((term) => words.some((w) => w.startsWith(term))).length;
}

/**
 * Busca por pedaço de palavra, ignorando acento e maiúscula ("feij" acha
 * "Feijão, carioca, cozido"). Todos os termos precisam aparecer. Ordem:
 * recentes primeiro (na ordem de `recentRefs`), depois começo de palavra, depois nome.
 */
export function searchFoods(
  foods: readonly CatalogFood[],
  query: string,
  recentRefs: readonly string[],
  limit?: number,
): CatalogFood[] {
  const terms = normalizeForSearch(query).split(' ').filter((t) => t.length > 0);
  if (terms.length === 0) return [];
  const recentRank = new Map(recentRefs.map((ref, i) => [ref, i]));
  const hits = foods.flatMap((food) => {
    const name = normalizeForSearch(food.name);
    if (!terms.every((t) => name.includes(t))) return [];
    return [{ food, recent: recentRank.get(food.ref) ?? Infinity, wordStart: wordStartHits(name, terms) }];
  });
  hits.sort(
    (a, b) =>
      a.recent - b.recent || b.wordStart - a.wordStart || a.food.name.localeCompare(b.food.name, 'pt-BR'),
  );
  const ordered = hits.map((h) => h.food);
  return limit === undefined ? ordered : ordered.slice(0, Math.max(0, limit));
}

/** Gramas (em milésimos) da porção: 2 ovos × 60 g = 120_000. ml × densidade. */
export function portionToGramsMilli(food: CatalogFood, portion: Portion): number {
  switch (portion.kind) {
    case 'measure':
      return Math.round(portion.countMilli * portion.gramsPerMeasure);
    case 'g':
      return Math.round(portion.gramsMilli);
    case 'ml':
      return Math.round(portion.mlMilli * food.gramsPerMl);
  }
}

/** Nutrientes da porção pela regra half-up de `scaleHalfUp`, sempre a partir de gramas. */
export function portionNutrients(food: CatalogFood, portion: Portion): Nutrients {
  return scaleNutrients(food.per100g, PER_100G_MILLI, portionToGramsMilli(food, portion));
}

/**
 * Snapshot da medida para o item (ausente quando a porção é g/ml digitados).
 * `approximate` é sempre true: toda medida caseira é aproximada, inclusive com o
 * peso ajustado pela pessoa ("o meu ovo tem 60 g" continua sendo uma média).
 */
export function portionSnapshotOf(food: CatalogFood, portion: Portion): PortionSnapshot | undefined {
  if (portion.kind !== 'measure') return undefined;
  const measure = food.measures.find((m) => m.id === portion.measureId);
  return {
    measureId: portion.measureId,
    measureLabel: measure?.label ?? portion.measureId,
    countMilli: portion.countMilli,
    gramsPerMeasure: portion.gramsPerMeasure,
    approximate: true,
  };
}
