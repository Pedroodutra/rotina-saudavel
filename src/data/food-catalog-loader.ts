import type { CatalogFood } from '../domain/food-catalog';

/**
 * Carrega o catálogo TACO sob demanda (H16, D3-2): `import()` do JSON gerado em
 * `src/data/seed/taco.generated.json`, que vira um chunk próprio, fora do bundle
 * inicial e precacheado pelo service worker (funciona offline). Memoriza o
 * resultado: a segunda chamada não importa de novo.
 */
export async function loadFoodCatalog(): Promise<readonly CatalogFood[]> {
  // SCAFFOLD: substituir em T-305
  throw new Error('não implementado');
}
