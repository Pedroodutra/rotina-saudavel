import { describe, expect, it } from 'vitest';
import { scaleHalfUp } from './nutrition';
import {
  TACO_ASSET_VERSION,
  decodeCatalog,
  normalizeForSearch,
  portionNutrients,
  portionSnapshotOf,
  portionToGramsMilli,
  searchFoods,
  type CatalogAsset,
  type CatalogFood,
  type Portion,
} from './food-catalog';

/**
 * T-303 (H16, D3-3, D3-4): catálogo de alimentos no domínio.
 * Asset compacto → `CatalogFood` (inteiros escalados por 100 g), busca sem acento,
 * porção → gramas e nutrientes pela mesma regra half-up do corte 2.
 */

/** Pedaço do asset real (valores copiados da TACO 4ª ed.). */
const ASSET: CatalogAsset = {
  version: TACO_ASSET_VERSION,
  source: 'TACO 4ª ed., NEPA/UNICAMP, 2011',
  license: 'Reprodução permitida com citação da fonte.',
  groups: ['Cereais e derivados', 'Ovos e derivados', 'Leguminosas e derivados', 'Gorduras e óleos'],
  foods: [
    [3, 'Arroz, tipo 1, cozido', 0, 128, 2.5, 28.1, 0.2, 1.6, 1],
    [488, 'Ovo, de galinha, inteiro, cozido/10minutos', 1, 146, 13.3, 0.6, 9.5, null, 146],
    [561, 'Feijão, carioca, cozido', 2, 76, 4.8, 13.6, 0.5, 8.5, 2],
    [259, 'Azeite, de dendê', 3, 884, 0, 0, 100, null, null],
  ],
};

function decodificado(id: number): CatalogFood {
  const food = decodeCatalog(ASSET).find((f) => f.tacoId === id);
  if (!food) throw new Error(`TACO ${id} não decodificado`);
  return food;
}

/** Alimento de catálogo montado à mão (para busca e porções). */
function alimento(tacoId: number, name: string, extra: Partial<CatalogFood> = {}): CatalogFood {
  return {
    ref: `taco:${tacoId}`,
    tacoId,
    name,
    group: 'Cereais e derivados',
    per100g: { energyMilliKcal: 100_000, proteinMg: 1_000, carbsMg: 1_000, fatMg: 1_000 },
    defaultKind: 'g',
    measures: [],
    gramsPerMl: 1,
    ...extra,
  };
}

const OVO = alimento(488, 'Ovo, de galinha, inteiro, cozido/10minutos', {
  group: 'Ovos e derivados',
  per100g: { energyMilliKcal: 146_000, proteinMg: 13_300, carbsMg: 600, fatMg: 9_500, sodiumMg: 146 },
  defaultKind: 'unit',
  measures: [{ id: 'unidade', label: 'unidade', grams: 50, approximate: true }],
});

const ARROZ = alimento(3, 'Arroz, tipo 1, cozido', {
  per100g: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200, fiberMg: 1_600, sodiumMg: 1 },
  measures: [{ id: 'colher-sopa', label: 'colher de sopa', grams: 25, approximate: true }],
});

const LEITE = alimento(9001, 'Leite, de vaca, integral, pó', {
  group: 'Leite e derivados',
  per100g: { energyMilliKcal: 60_000, proteinMg: 3_000, carbsMg: 4_500, fatMg: 3_200 },
  defaultKind: 'ml',
  gramsPerMl: 1.03,
});

const DUAS_UNIDADES_DE_60G: Portion = { kind: 'measure', measureId: 'unidade', countMilli: 2_000, gramsPerMeasure: 60 };

// ---------------------------------------------------------------------------
// decodeCatalog
// ---------------------------------------------------------------------------

describe('decodeCatalog', () => {
  it('devolve um alimento por linha do asset, na mesma ordem', () => {
    expect(decodeCatalog(ASSET).map((f) => f.tacoId)).toEqual([3, 488, 561, 259]);
  });

  it('o ref é "taco:<id>" e o nome e o grupo vêm do asset', () => {
    expect(decodificado(561)).toMatchObject({ ref: 'taco:561', tacoId: 561, name: 'Feijão, carioca, cozido', group: 'Leguminosas e derivados' });
  });

  it('converte kcal para mili-kcal e gramas para mg (arroz: 128 kcal, 2,5/28,1/0,2 g, 1,6 g de fibra, 1 mg de sódio)', () => {
    expect(decodificado(3).per100g).toEqual({
      energyMilliKcal: 128_000,
      proteinMg: 2_500,
      carbsMg: 28_100,
      fatMg: 200,
      fiberMg: 1_600,
      sodiumMg: 1,
    });
  });

  it('sem erro de ponto flutuante: 13,3 g de proteína do ovo vira 13.300 mg exatos', () => {
    expect(decodificado(488).per100g.proteinMg).toBe(13_300);
  });

  it('todos os valores por 100 g são inteiros', () => {
    for (const f of decodeCatalog(ASSET)) {
      for (const v of Object.values(f.per100g)) expect(Number.isInteger(v), f.name).toBe(true);
    }
  });

  it('fibra null no asset ⇒ o campo fiberMg não existe', () => {
    expect(decodificado(488).per100g).not.toHaveProperty('fiberMg');
  });

  it('sódio null no asset ⇒ o campo sodiumMg não existe', () => {
    expect(decodificado(259).per100g).not.toHaveProperty('sodiumMg');
  });

  it('sem densidade curada, gramsPerMl = 1', () => {
    for (const f of decodeCatalog(ASSET)) expect(f.gramsPerMl, f.name).toBe(1);
  });

  it('asset sem alimentos ⇒ lista vazia', () => {
    expect(decodeCatalog({ ...ASSET, foods: [] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// normalizeForSearch / searchFoods
// ---------------------------------------------------------------------------

describe('normalizeForSearch', () => {
  it('tira acento e põe em minúsculas ("Feijão" → "feijao")', () => {
    expect(normalizeForSearch('Feijão')).toBe('feijao');
  });

  it('trata ç e til ("Maçã" → "maca", "Pão" → "pao")', () => {
    expect(normalizeForSearch('Maçã')).toBe('maca');
    expect(normalizeForSearch('Pão')).toBe('pao');
  });

  it('colapsa espaços e tira das pontas', () => {
    expect(normalizeForSearch('  ARROZ   Tipo 1 ')).toBe('arroz tipo 1');
  });
});

describe('searchFoods', () => {
  const CATALOGO: CatalogFood[] = [
    alimento(1, 'Arroz, integral, cozido'),
    ARROZ,
    alimento(561, 'Feijão, carioca, cozido'),
    alimento(562, 'Feijão, carioca, cru'),
    alimento(563, 'Feijão, preto, cozido'),
    alimento(100, 'Abacate, novo'),
    OVO,
    alimento(200, 'Farinha, de arroz'),
  ];

  const nomes = (r: CatalogFood[]): string[] => r.map((f) => f.name);

  it('acha por pedaço de palavra: "feij" acha "Feijão, carioca, cozido"', () => {
    expect(nomes(searchFoods(CATALOGO, 'feij', []))).toContain('Feijão, carioca, cozido');
  });

  it('ignora acento e maiúscula: "FEIJAO" e "feijão" dão o mesmo resultado', () => {
    expect(nomes(searchFoods(CATALOGO, 'FEIJAO', []))).toEqual(nomes(searchFoods(CATALOGO, 'feijão', [])));
    expect(searchFoods(CATALOGO, 'FEIJAO', [])).toHaveLength(3);
  });

  it('todos os termos precisam aparecer: "feij car" acha os cariocas e não o preto', () => {
    const r = nomes(searchFoods(CATALOGO, 'feij car', []));
    expect(r.sort()).toEqual(['Feijão, carioca, cozido', 'Feijão, carioca, cru']);
  });

  it('os termos valem em qualquer ordem: "cozido arroz" acha os dois arrozes cozidos', () => {
    expect(nomes(searchFoods(CATALOGO, 'cozido arroz', [])).sort()).toEqual(['Arroz, integral, cozido', 'Arroz, tipo 1, cozido']);
  });

  it('nada encontrado ⇒ lista vazia', () => {
    expect(searchFoods(CATALOGO, 'chocolate', [])).toEqual([]);
  });

  it('recentes primeiro, na ordem de recentRefs', () => {
    const r = searchFoods(CATALOGO, 'arroz', ['taco:200', 'taco:3']);
    expect(r.slice(0, 2).map((f) => f.ref)).toEqual(['taco:200', 'taco:3']);
  });

  it('um recente que não casa com a busca não aparece', () => {
    expect(searchFoods(CATALOGO, 'arroz', ['taco:488']).map((f) => f.ref)).not.toContain('taco:488');
  });

  it('depois dos recentes, termo no começo de uma palavra vem antes de termo no meio da palavra', () => {
    // "Ovo, ..." começa com "ovo"; "Abacate, novo" só tem "ovo" no meio de "novo".
    expect(nomes(searchFoods(CATALOGO, 'ovo', []))).toEqual(['Ovo, de galinha, inteiro, cozido/10minutos', 'Abacate, novo']);
  });

  it('empate de relevância ⇒ ordem alfabética do nome', () => {
    expect(nomes(searchFoods(CATALOGO, 'arroz', []))).toEqual(['Arroz, integral, cozido', 'Arroz, tipo 1, cozido', 'Farinha, de arroz']);
  });

  it('respeita o limite', () => {
    expect(searchFoods(CATALOGO, 'feij', [], 2)).toHaveLength(2);
  });

  it('não altera a lista recebida', () => {
    const copia = [...CATALOGO];
    searchFoods(CATALOGO, 'arroz', ['taco:200']);
    expect(CATALOGO).toEqual(copia);
  });
});

// ---------------------------------------------------------------------------
// Porções
// ---------------------------------------------------------------------------

describe('portionToGramsMilli', () => {
  it('2 ovos × 60 g = 120 g (120.000 mg)', () => {
    expect(portionToGramsMilli(OVO, DUAS_UNIDADES_DE_60G)).toBe(120_000);
  });

  it('1,5 colher de sopa × 25 g = 37,5 g', () => {
    expect(portionToGramsMilli(ARROZ, { kind: 'measure', measureId: 'colher-sopa', countMilli: 1_500, gramsPerMeasure: 25 })).toBe(37_500);
  });

  it('gramas digitados passam direto', () => {
    expect(portionToGramsMilli(ARROZ, { kind: 'g', gramsMilli: 100_000 })).toBe(100_000);
  });

  it('ml vira gramas pela densidade: 200 ml de leite × 1,03 g/ml = 206 g', () => {
    expect(portionToGramsMilli(LEITE, { kind: 'ml', mlMilli: 200_000 })).toBe(206_000);
  });

  it('ml com densidade 1 = mesmo número em gramas', () => {
    expect(portionToGramsMilli(ARROZ, { kind: 'ml', mlMilli: 150_000 })).toBe(150_000);
  });

  it('o resultado é sempre inteiro (1 medida de 0,3333 g ⇒ 333)', () => {
    const g = portionToGramsMilli(ARROZ, { kind: 'measure', measureId: 'colher-sopa', countMilli: 1_000, gramsPerMeasure: 0.3333 });
    expect(Number.isInteger(g)).toBe(true);
    expect(g).toBe(333);
  });

  it('quantidade zero ⇒ 0 g', () => {
    expect(portionToGramsMilli(OVO, { kind: 'measure', measureId: 'unidade', countMilli: 0, gramsPerMeasure: 60 })).toBe(0);
  });
});

describe('portionNutrients', () => {
  it('aceite do arroz: 100 g ⇒ 128 kcal, 2,5 g de proteína, 28,1 g de carboidrato e 0,2 g de gordura', () => {
    expect(portionNutrients(ARROZ, { kind: 'g', gramsMilli: 100_000 })).toMatchObject({
      energyMilliKcal: 128_000,
      proteinMg: 2_500,
      carbsMg: 28_100,
      fatMg: 200,
    });
  });

  it('aceite do ovo: 2 unidades a 60 g ⇒ nutrientes de 120 g', () => {
    expect(portionNutrients(OVO, DUAS_UNIDADES_DE_60G)).toEqual({
      energyMilliKcal: 175_200,
      proteinMg: 15_960,
      carbsMg: 720,
      fatMg: 11_400,
      sodiumMg: 175,
    });
  });

  it('2 unidades de 60 g dão exatamente o mesmo que 120 g digitados', () => {
    expect(portionNutrients(OVO, DUAS_UNIDADES_DE_60G)).toEqual(portionNutrients(OVO, { kind: 'g', gramsMilli: 120_000 }));
  });

  it('usa o scaleHalfUp do corte 2 sobre a base de 100 g, campo a campo', () => {
    const gramas = 37_500;
    const r = portionNutrients(ARROZ, { kind: 'g', gramsMilli: gramas });
    expect(r).toEqual({
      energyMilliKcal: scaleHalfUp(128_000, 100_000, gramas),
      proteinMg: scaleHalfUp(2_500, 100_000, gramas),
      carbsMg: scaleHalfUp(28_100, 100_000, gramas),
      fatMg: scaleHalfUp(200, 100_000, gramas),
      fiberMg: scaleHalfUp(1_600, 100_000, gramas),
      sodiumMg: scaleHalfUp(1, 100_000, gramas),
    });
  });

  it('arredonda meio para cima: 146 mg de sódio × 125 g = 182,5 ⇒ 183 mg', () => {
    expect(portionNutrients(OVO, { kind: 'g', gramsMilli: 125_000 }).sodiumMg).toBe(183);
  });

  it('escala fibra e sódio quando existem (arroz, 200 g ⇒ 3,2 g de fibra e 2 mg de sódio)', () => {
    expect(portionNutrients(ARROZ, { kind: 'g', gramsMilli: 200_000 })).toMatchObject({ fiberMg: 3_200, sodiumMg: 2 });
  });

  it('sem fibra no alimento, o resultado não ganha o campo fiberMg', () => {
    expect(portionNutrients(OVO, DUAS_UNIDADES_DE_60G)).not.toHaveProperty('fiberMg');
  });

  it('ml passa pela densidade antes de escalar (200 ml de leite = 206 g)', () => {
    expect(portionNutrients(LEITE, { kind: 'ml', mlMilli: 200_000 }).energyMilliKcal).toBe(scaleHalfUp(60_000, 100_000, 206_000));
  });
});

describe('portionSnapshotOf', () => {
  it('medida ⇒ guarda id, rótulo, quantidade e o peso usado no cálculo', () => {
    expect(portionSnapshotOf(OVO, DUAS_UNIDADES_DE_60G)).toMatchObject({
      measureId: 'unidade',
      measureLabel: 'unidade',
      countMilli: 2_000,
      gramsPerMeasure: 60,
    });
  });

  it('medida com o peso curado ⇒ marcada como aproximada', () => {
    expect(portionSnapshotOf(OVO, { kind: 'measure', measureId: 'unidade', countMilli: 1_000, gramsPerMeasure: 50 })).toMatchObject({
      gramsPerMeasure: 50,
      approximate: true,
    });
  });

  it('gramas digitados ⇒ sem snapshot de medida', () => {
    expect(portionSnapshotOf(ARROZ, { kind: 'g', gramsMilli: 100_000 })).toBeUndefined();
  });

  it('ml digitados ⇒ sem snapshot de medida', () => {
    expect(portionSnapshotOf(LEITE, { kind: 'ml', mlMilli: 200_000 })).toBeUndefined();
  });
});
