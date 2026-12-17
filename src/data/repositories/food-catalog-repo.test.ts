import 'fake-indexeddb/auto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogFood, Portion } from '../../domain/food-catalog';
import type { IsoUtc, TimeZoneId } from '../../domain/types';
import { RotinaDB } from '../db';
import { loadFoodCatalog } from '../food-catalog-loader';
import { FoodCatalogRepository } from './food-catalog-repo';
import { NutritionRepository } from './nutrition-repo';

/**
 * T-305 (H16, D3-2, D3-3): catálogo TACO carregado sob demanda + preferências por alimento.
 * - `loadFoodCatalog()` faz `import()` do JSON gerado (chunk próprio, fora do bundle
 *   inicial, precacheado) e memoriza: a 2ª chamada devolve o mesmo array.
 * - `catalog()` aplica as medidas curadas (`FOOD_MEASURES`, ou `GROUP_DEFAULTS` do
 *   grupo) e os ajustes da pessoa (`foodPrefs.measureGramsOverride`).
 * - `saveMeasureGrams` grava o peso de UMA medida para aquele alimento.
 * - `addCatalogItem` grava o item (snapshot + gramas da porção + `portionSnapshot`)
 *   e atualiza os recentes NA MESMA TRANSAÇÃO.
 * Contratos inferidos:
 * - O item do catálogo usa `foodId = ref` ("taco:3"), base 100 g e `per100g` como snapshot;
 *   `consumedQuantityMilli` é sempre em gramas (ml passa pela densidade).
 * - Os recentes de `search` são os `foodPrefs` por `lastUsedAtUtc`, do mais novo ao mais velho.
 * - `saveMeasureGrams` com peso ≤ 0/não finito, medida que o alimento não tem ou
 *   alimento fora do catálogo ⇒ rejeita sem gravar; ajustar uma medida mantém as outras.
 * - `addCatalogItem` com refeição inexistente ou quantidade ≤ 0 ⇒ rejeita sem gravar nada.
 * - Em `catalog()`, o ajuste troca o `grams` da medida; o resto da medida fica igual.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-17T15:00:00.000Z';
const DEPOIS: IsoUtc = '2026-12-17T15:10:00.000Z';

const ARROZ = 'taco:3';
const OVO = 'taco:488';
const ACHOCOLATADO = 'taco:455';
const FEIJAO_CARIOCA = 'taco:561';
const FEIJAO_PRETO = 'taco:567';

let db: RotinaDB;
let repo: FoodCatalogRepository;
let nutricao: NutritionRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-catalogo-${crypto.randomUUID()}`);
  repo = new FoodCatalogRepository(db);
  nutricao = new NutritionRepository(db);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

/** Rejeita por uma regra de verdade, não pelo stub do andaime ("não implementado"). */
async function rejeitaPelaRegra(promessa: Promise<unknown>): Promise<void> {
  const erro = await promessa.then(
    () => undefined,
    (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
  );
  expect(erro, 'deveria rejeitar').toBeInstanceOf(Error);
  expect(erro?.message).not.toMatch(/não implementado/);
}

async function alimento(ref: string): Promise<CatalogFood> {
  const food = (await repo.catalog()).find((f) => f.ref === ref);
  if (!food) throw new Error(`${ref} fora do catálogo`);
  return food;
}

async function refeicao(): Promise<string> {
  const meal = await nutricao.createMeal({ mealType: 'lunch', occurredAtUtc: AGORA, timeZoneId: SP }, AGORA);
  return meal.id;
}

const CEM_GRAMAS: Portion = { kind: 'g', gramsMilli: 100_000 };
const DOIS_OVOS_DE_60G: Portion = { kind: 'measure', measureId: 'unidade', countMilli: 2_000, gramsPerMeasure: 60 };

// ---------------------------------------------------------------------------

describe('loadFoodCatalog: sob demanda, memorizado e offline', () => {
  it('carrega os 591 alimentos do asset', async () => {
    expect(await loadFoodCatalog()).toHaveLength(591);
  });

  it('memoriza: a segunda chamada devolve o mesmo array', async () => {
    const primeira = await loadFoodCatalog();
    expect(await loadFoodCatalog()).toBe(primeira);
  });

  it('decodifica pelos valores da TACO: "Arroz, tipo 1, cozido" = 128 kcal, 2,5/28,1/0,2 g por 100 g', async () => {
    const arroz = (await loadFoodCatalog()).find((f) => f.ref === ARROZ);
    expect(arroz).toMatchObject({
      name: 'Arroz, tipo 1, cozido',
      per100g: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 },
    });
  });

  it('não faz requisição de rede', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await loadFoodCatalog();
      await repo.catalog();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('o loader usa import() dinâmico do JSON gerado', () => {
    const fonte = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../food-catalog-loader.ts'), 'utf8');
    expect(fonte).toMatch(/import\(\s*['"]\.\/seed\/taco\.generated\.json['"]\s*\)/);
  });

  it('nenhum módulo de produção importa o JSON da TACO de forma estática (fica fora do bundle inicial)', () => {
    const src = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const arquivos: string[] = [];
    const varrer = (dir: string): void => {
      for (const nome of readdirSync(dir)) {
        const caminho = join(dir, nome);
        if (statSync(caminho).isDirectory()) varrer(caminho);
        else if (/\.(ts|tsx)$/.test(nome) && !/\.test\.tsx?$/.test(nome)) arquivos.push(caminho);
      }
    };
    varrer(src);
    const estaticos = arquivos.filter((f) => /^\s*import[^(]*from\s*['"][^'"]*taco\.generated\.json['"]/m.test(readFileSync(f, 'utf8')));
    expect(estaticos).toEqual([]);
  });
});

describe('catalog: medidas curadas', () => {
  it('traz os 591 alimentos', async () => {
    expect(await repo.catalog()).toHaveLength(591);
  });

  it('ovo vem em unidade: "1 unidade ≈ 50 g", aproximado', async () => {
    const ovo = await alimento(OVO);
    expect(ovo.defaultKind).toBe('unit');
    expect(ovo.measures[0]).toEqual({ id: 'unidade', label: 'unidade', grams: 50, approximate: true });
  });

  it('arroz vem em gramas, com colher de sopa e escumadeira', async () => {
    const arroz = await alimento(ARROZ);
    expect(arroz.defaultKind).toBe('g');
    expect(arroz.measures.map((m) => m.id)).toEqual(expect.arrayContaining(['colher-sopa', 'escumadeira']));
  });

  it('achocolatado vem em ml, com a densidade curada (1,06 g/ml)', async () => {
    const leite = await alimento(ACHOCOLATADO);
    expect(leite.defaultKind).toBe('ml');
    expect(leite.gramsPerMl).toBeCloseTo(1.06, 6);
  });

  it('alimento sem entrada própria usa o padrão do grupo (feijão carioca: concha de 100 g)', async () => {
    const feijao = await alimento(FEIJAO_CARIOCA);
    expect(feijao.defaultKind).toBe('g');
    expect(feijao.measures).toContainEqual({ id: 'concha', label: 'concha média', grams: 100, approximate: true });
  });

  it('todo alimento sai com pelo menos uma medida', async () => {
    const semMedida = (await repo.catalog()).filter((f) => f.measures.length === 0).map((f) => f.name);
    expect(semMedida).toEqual([]);
  });
});

describe('saveMeasureGrams: "o meu ovo tem 60 g"', () => {
  it('grava o ajuste nas preferências daquele alimento', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    expect((await repo.prefs(OVO))?.measureGramsOverride).toEqual({ unidade: 60 });
  });

  it('catalog() passa a mostrar a medida com o peso ajustado', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    expect((await alimento(OVO)).measures[0]).toMatchObject({ id: 'unidade', label: 'unidade', grams: 60 });
  });

  it('o ajuste vale só para aquele alimento', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    expect((await alimento('taco:182')).measures[0]).toMatchObject({ id: 'unidade', grams: 65 });
  });

  it('ajustar de novo troca o valor', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    await repo.saveMeasureGrams(OVO, 'unidade', 55);
    expect((await alimento(OVO)).measures[0]?.grams).toBe(55);
  });

  it('ajustar outra medida mantém o ajuste anterior', async () => {
    await repo.saveMeasureGrams(ARROZ, 'colher-sopa', 30);
    await repo.saveMeasureGrams(ARROZ, 'escumadeira', 100);
    expect((await repo.prefs(ARROZ))?.measureGramsOverride).toEqual({ 'colher-sopa': 30, escumadeira: 100 });
  });

  it('ajustar não apaga os recentes', async () => {
    await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    expect(await repo.prefs(OVO)).toMatchObject({ lastUsedAtUtc: AGORA, useCount: 1 });
  });

  it.each([0, -10, Number.NaN, Number.POSITIVE_INFINITY])('peso %s ⇒ rejeita', async (gramas) => {
    await rejeitaPelaRegra(repo.saveMeasureGrams(OVO, 'unidade', gramas));
  });

  it('peso inválido ⇒ nada gravado (e o ajuste de outro alimento fica)', async () => {
    await repo.saveMeasureGrams(ARROZ, 'colher-sopa', 30);
    await repo.saveMeasureGrams(OVO, 'unidade', 0).catch(() => undefined);
    expect(await repo.prefs(OVO)).toBeUndefined();
    expect((await repo.prefs(ARROZ))?.measureGramsOverride).toEqual({ 'colher-sopa': 30 });
  });

  it('medida que o alimento não tem ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.saveMeasureGrams(OVO, 'concha', 60));
  });

  it('alimento fora do catálogo ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.saveMeasureGrams('taco:99999', 'unidade', 60));
  });
});

describe('addCatalogItem: aceites de H16', () => {
  it('aceite do arroz: 100 g ⇒ 128 kcal, 2,5 g de proteína, 28,1 g de carboidrato e 0,2 g de gordura', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(ARROZ), CEM_GRAMAS, AGORA);
    expect(item.totals).toMatchObject({ energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 });
  });

  it('aceite do arroz: a refeição é gravada com esses valores', async () => {
    const mealId = await refeicao();
    await repo.addCatalogItem(mealId, await alimento(ARROZ), CEM_GRAMAS, AGORA);
    const [dia] = await nutricao.mealsOn('2026-12-17');
    expect(dia?.meal.id).toBe(mealId);
    expect(dia?.items).toHaveLength(1);
    expect(dia?.items[0]?.totals).toMatchObject({ energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 });
  });

  it('aceite do arroz: entra no total do dia (128 kcal)', async () => {
    await repo.addCatalogItem(await refeicao(), await alimento(ARROZ), CEM_GRAMAS, AGORA);
    const totais = await nutricao.totalsBetween('2026-12-17', '2026-12-17');
    expect(totais['2026-12-17']?.energyMilliKcal).toBe(128_000);
  });

  it('aceite do ovo: 2 unidades de 60 g ⇒ a refeição grava 120 g', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect(item.consumedQuantityMilli).toBe(120_000);
  });

  it('aceite do ovo: nutrientes de 120 g (175,2 kcal, 15,96 g de proteína, 175 mg de sódio)', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect(item.totals).toEqual({ energyMilliKcal: 175_200, proteinMg: 15_960, carbsMg: 720, fatMg: 11_400, sodiumMg: 175 });
  });

  it('aceite do ovo: guarda a medida usada (2 × unidade de 60 g)', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect(item.portionSnapshot).toMatchObject({ measureId: 'unidade', measureLabel: 'unidade', countMilli: 2_000, gramsPerMeasure: 60 });
  });

  it('o item gravado no banco é o devolvido', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect(await db.mealItems.get(item.id)).toEqual(item);
  });

  it('o snapshot é o do catálogo: id "taco:3", nome, base 100 g e valores por 100 g', async () => {
    const arroz = await alimento(ARROZ);
    const item = await repo.addCatalogItem(await refeicao(), arroz, CEM_GRAMAS, AGORA);
    expect(item).toMatchObject({
      foodId: ARROZ,
      foodNameSnapshot: 'Arroz, tipo 1, cozido',
      baseQuantityMilliSnapshot: 100_000,
      baseUnitSnapshot: 'g',
      perBaseSnapshot: arroz.per100g,
    });
  });

  it('gramas digitados ⇒ sem portionSnapshot', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(ARROZ), CEM_GRAMAS, AGORA);
    expect(item).not.toHaveProperty('portionSnapshot');
  });

  it('ml passa pela densidade: 200 ml de achocolatado = 212 g', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(ACHOCOLATADO), { kind: 'ml', mlMilli: 200_000 }, AGORA);
    expect(item.consumedQuantityMilli).toBe(212_000);
    expect(item.baseUnitSnapshot).toBe('g');
  });

  it('com a medida curada (50 g), o snapshot sai marcado como aproximado', async () => {
    const item = await repo.addCatalogItem(
      await refeicao(),
      await alimento(OVO),
      { kind: 'measure', measureId: 'unidade', countMilli: 1_000, gramsPerMeasure: 50 },
      AGORA,
    );
    expect(item.portionSnapshot?.approximate).toBe(true);
  });

  it('mudar o ajuste depois não muda o que já está no diário', async () => {
    const item = await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    await repo.saveMeasureGrams(OVO, 'unidade', 70);
    expect(await db.mealItems.get(item.id)).toEqual(item);
  });
});

describe('addCatalogItem: recentes na mesma transação', () => {
  it('o primeiro uso cria a preferência com o instante e a contagem 1', async () => {
    await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect(await repo.prefs(OVO)).toMatchObject({ foodRef: OVO, lastUsedAtUtc: AGORA, useCount: 1 });
  });

  it('o segundo uso atualiza o instante e soma a contagem', async () => {
    const mealId = await refeicao();
    await repo.addCatalogItem(mealId, await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    await repo.addCatalogItem(mealId, await alimento(OVO), DOIS_OVOS_DE_60G, DEPOIS);
    expect(await repo.prefs(OVO)).toMatchObject({ lastUsedAtUtc: DEPOIS, useCount: 2 });
  });

  it('guarda a última medida escolhida', async () => {
    await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect((await repo.prefs(OVO))?.lastMeasureId).toBe('unidade');
  });

  it('usar o alimento não apaga o ajuste de peso', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    await repo.addCatalogItem(await refeicao(), await alimento(OVO), DOIS_OVOS_DE_60G, AGORA);
    expect((await repo.prefs(OVO))?.measureGramsOverride).toEqual({ unidade: 60 });
  });

  it('alimento nunca usado não tem preferência', async () => {
    expect(await repo.prefs(OVO)).toBeUndefined();
  });

  it('falha ao gravar a preferência ⇒ o item também não é gravado', async () => {
    const mealId = await refeicao();
    const ovo = await alimento(OVO);
    db.foodPrefs.hook('creating', () => {
      throw new Error('falha injetada');
    });
    await expect(repo.addCatalogItem(mealId, ovo, DOIS_OVOS_DE_60G, AGORA)).rejects.toThrow();
    expect(await db.mealItems.count()).toBe(0);
  });

  it('falha ao gravar o item ⇒ os recentes não mudam', async () => {
    const mealId = await refeicao();
    const ovo = await alimento(OVO);
    db.mealItems.hook('creating', () => {
      throw new Error('falha injetada');
    });
    await expect(repo.addCatalogItem(mealId, ovo, DOIS_OVOS_DE_60G, AGORA)).rejects.toThrow();
    expect(await db.foodPrefs.count()).toBe(0);
  });

  it('refeição inexistente ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.addCatalogItem('nao-existe', await alimento(OVO), DOIS_OVOS_DE_60G, AGORA));
  });

  it('refeição inexistente ⇒ nem item nem recente', async () => {
    await repo.addCatalogItem('nao-existe', await alimento(OVO), DOIS_OVOS_DE_60G, AGORA).catch(() => undefined);
    expect(await db.mealItems.count()).toBe(0);
    expect(await db.foodPrefs.count()).toBe(0);
  });

  it('quantidade zero ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.addCatalogItem(await refeicao(), await alimento(ARROZ), { kind: 'g', gramsMilli: 0 }, AGORA));
  });

  it('zero medidas ⇒ rejeita', async () => {
    await rejeitaPelaRegra(
      repo.addCatalogItem(
        await refeicao(),
        await alimento(OVO),
        { kind: 'measure', measureId: 'unidade', countMilli: 0, gramsPerMeasure: 60 },
        AGORA,
      ),
    );
  });
});

describe('search: busca com recentes primeiro', () => {
  it('ignora acento e maiúscula: "FEIJAO" acha "Feijão, carioca, cozido"', async () => {
    expect((await repo.search('FEIJAO')).map((f) => f.name)).toContain('Feijão, carioca, cozido');
  });

  it('acha por pedaço de palavra: "feij" acha "Feijão, carioca, cozido"', async () => {
    expect((await repo.search('feij')).map((f) => f.name)).toContain('Feijão, carioca, cozido');
  });

  it('texto vazio ⇒ nenhum resultado', async () => {
    expect(await repo.search('   ')).toEqual([]);
  });

  it('respeita o limite', async () => {
    expect(await repo.search('arroz', 2)).toHaveLength(2);
  });

  it('o alimento usado recentemente aparece primeiro', async () => {
    await repo.addCatalogItem(await refeicao(), await alimento(FEIJAO_PRETO), CEM_GRAMAS, AGORA);
    expect((await repo.search('feij'))[0]?.ref).toBe(FEIJAO_PRETO);
  });

  it('entre os recentes, o mais novo vem antes', async () => {
    const mealId = await refeicao();
    await repo.addCatalogItem(mealId, await alimento(FEIJAO_PRETO), CEM_GRAMAS, AGORA);
    await repo.addCatalogItem(mealId, await alimento(FEIJAO_CARIOCA), CEM_GRAMAS, DEPOIS);
    expect((await repo.search('feij')).slice(0, 2).map((f) => f.ref)).toEqual([FEIJAO_CARIOCA, FEIJAO_PRETO]);
  });

  it('os resultados já vêm com as medidas e os ajustes aplicados', async () => {
    await repo.saveMeasureGrams(OVO, 'unidade', 60);
    const ovo = (await repo.search('ovo galinha inteiro cozido')).find((f) => f.ref === OVO);
    expect(ovo?.defaultKind).toBe('unit');
    expect(ovo?.measures[0]?.grams).toBe(60);
  });
});
