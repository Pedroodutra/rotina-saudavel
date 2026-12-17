import { decodeCatalog, type CatalogAsset, type CatalogFood } from '../domain/food-catalog';

let loading: Promise<readonly CatalogFood[]> | undefined;

/**
 * Carrega o catálogo TACO sob demanda (H16, D3-2): `import()` do JSON gerado em
 * `src/data/seed/taco.generated.json`, que vira um chunk próprio, fora do bundle
 * inicial e precacheado pelo service worker (funciona offline). Memoriza o
 * resultado: a segunda chamada não importa de novo. Se o import falhar, a próxima
 * chamada tenta outra vez.
 */
export function loadFoodCatalog(): Promise<readonly CatalogFood[]> {
  loading ??= import('./seed/taco.generated.json').then(
    // O JSON é inferido como arrays heterogêneos; o formato é garantido por taco-asset.test.ts.
    (mod) => Object.freeze(decodeCatalog(mod.default as unknown as CatalogAsset)),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
