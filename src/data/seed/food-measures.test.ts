import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CatalogAsset, HouseholdMeasure } from '../../domain/food-catalog';
import { FOOD_MEASURES, GROUP_DEFAULTS, type FoodMeasureSpec } from './food-measures';

/**
 * T-304 (H16, D3-3): medidas caseiras curadas para este app.
 * - `FOOD_MEASURES[tacoId]` vale para o alimento; quem não tem entrada usa
 *   `GROUP_DEFAULTS[grupo TACO]` (é a regra documentada em `food-measures.ts`).
 * - Contados (ovo, pão francês, banana, maçã) em unidade; arroz, feijão e carnes
 *   em g com medidas caseiras; leite e sucos em ml com copo e xícara.
 * - Todo peso é médio, > 0 e marcado `approximate: true`.
 * Contrato assumido aqui: num alimento contado em unidade, a PRIMEIRA medida é a
 * unidade ("1 unidade ≈ 50 g"), e o rótulo dela tem a palavra "unidade".
 */

const AQUI = dirname(fileURLToPath(import.meta.url));
const ASSET: CatalogAsset = JSON.parse(readFileSync(resolve(AQUI, 'taco.generated.json'), 'utf8')) as CatalogAsset;

type Linha = CatalogAsset['foods'][number];

const POR_ID = new Map<number, Linha>(ASSET.foods.map((f) => [f[0], f]));

function alimento(id: number): Linha {
  const f = POR_ID.get(id);
  if (!f) throw new Error(`TACO ${id} não está no asset`);
  return f;
}

function grupoDe(id: number): string {
  const g = ASSET.groups[alimento(id)[2]];
  if (g === undefined) throw new Error(`grupo do TACO ${id} fora da lista`);
  return g;
}

/** Medidas que valem para o alimento: as dele ou, sem entrada, as do grupo. */
function specDe(id: number): FoodMeasureSpec | undefined {
  return FOOD_MEASURES[id] ?? GROUP_DEFAULTS[grupoDe(id)];
}

function specObrigatoria(id: number): FoodMeasureSpec {
  const s = specDe(id);
  if (!s) throw new Error(`TACO ${id} (${alimento(id)[1]}) sem medidas`);
  return s;
}

function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function rotulos(spec: FoodMeasureSpec): string[] {
  return spec.measures.map((m) => semAcento(m.label));
}

function primeira(spec: FoodMeasureSpec): HouseholdMeasure {
  const m = spec.measures[0];
  if (!m) throw new Error('sem medidas');
  return m;
}

const OVO_COZIDO = 488;
const OVO_CRU = 489;
const OVO_FRITO = 490;
const PAO_FRANCES = 53;
const BANANA_NANICA = 179;
const BANANA_PRATA = 182;
const MACA_ARGENTINA = 221;
const MACA_FUJI = 222;

const ARROZ = 3;
const FEIJAO = 561;
const PATINHO_GRELHADO = 377;
const FRANGO_PEITO_GRELHADO = 410;

const LEITE_CABRA = 454;
const LEITE_ACHOCOLATADO = 455;
const SUCO_LARANJA_BAIA = 209;
const SUCO_LARANJA_PERA = 215;
const SUCO_LARANJA_VALENCIA = 217;
const SUCO_TANGERINA = 252;

const TODAS_AS_SPECS: Array<[string, FoodMeasureSpec]> = [
  ...Object.entries(FOOD_MEASURES).map(([id, s]): [string, FoodMeasureSpec] => [`TACO ${id}`, s]),
  ...Object.entries(GROUP_DEFAULTS).map(([g, s]): [string, FoodMeasureSpec] => [`grupo ${g}`, s]),
];

describe('alimentos contados aparecem em unidade', () => {
  it.each([
    ['ovo cozido', OVO_COZIDO],
    ['ovo cru', OVO_CRU],
    ['ovo frito', OVO_FRITO],
    ['pão francês', PAO_FRANCES],
    ['banana nanica', BANANA_NANICA],
    ['banana prata', BANANA_PRATA],
    ['maçã argentina', MACA_ARGENTINA],
    ['maçã fuji', MACA_FUJI],
  ])('%s: unidade padrão = unit', (_nome, id) => {
    expect(specObrigatoria(id).defaultKind).toBe('unit');
  });

  it.each([
    ['ovo cozido', OVO_COZIDO],
    ['pão francês', PAO_FRANCES],
    ['banana prata', BANANA_PRATA],
    ['maçã fuji', MACA_FUJI],
  ])('%s: a primeira medida é a unidade ("1 unidade ≈ … g")', (_nome, id) => {
    expect(semAcento(primeira(specObrigatoria(id)).label)).toMatch(/unidade/);
  });

  it('1 ovo pesa em média entre 40 e 65 g (exemplo da spec: ≈ 50 g)', () => {
    const g = primeira(specObrigatoria(OVO_COZIDO)).grams;
    expect(g).toBeGreaterThanOrEqual(40);
    expect(g).toBeLessThanOrEqual(65);
  });

  it('1 pão francês pesa em média entre 40 e 60 g', () => {
    const g = primeira(specObrigatoria(PAO_FRANCES)).grams;
    expect(g).toBeGreaterThanOrEqual(40);
    expect(g).toBeLessThanOrEqual(60);
  });

  it('1 banana (parte comestível) pesa em média entre 50 e 130 g', () => {
    const g = primeira(specObrigatoria(BANANA_PRATA)).grams;
    expect(g).toBeGreaterThanOrEqual(50);
    expect(g).toBeLessThanOrEqual(130);
  });

  it('1 maçã pesa em média entre 100 e 200 g', () => {
    const g = primeira(specObrigatoria(MACA_FUJI)).grams;
    expect(g).toBeGreaterThanOrEqual(100);
    expect(g).toBeLessThanOrEqual(200);
  });
});

describe('arroz, feijão e carnes aparecem em gramas, com medidas caseiras', () => {
  it.each([
    ['arroz', ARROZ],
    ['feijão', FEIJAO],
    ['patinho grelhado', PATINHO_GRELHADO],
    ['peito de frango grelhado', FRANGO_PEITO_GRELHADO],
  ])('%s: unidade padrão = g, com pelo menos uma medida caseira', (_nome, id) => {
    const spec = specObrigatoria(id);
    expect(spec.defaultKind).toBe('g');
    expect(spec.measures.length).toBeGreaterThan(0);
  });

  it('arroz tem colher de sopa e escumadeira', () => {
    const r = rotulos(specObrigatoria(ARROZ));
    expect(r.some((l) => l.includes('colher de sopa'))).toBe(true);
    expect(r.some((l) => l.includes('escumadeira'))).toBe(true);
  });

  it('feijão tem concha', () => {
    expect(rotulos(specObrigatoria(FEIJAO)).some((l) => l.includes('concha'))).toBe(true);
  });

  it('entre arroz, feijão e carnes aparecem colher de sopa, concha, escumadeira, fatia e xícara', () => {
    const todas = [ARROZ, FEIJAO, PATINHO_GRELHADO, FRANGO_PEITO_GRELHADO].flatMap((id) => rotulos(specObrigatoria(id)));
    for (const medida of ['colher de sopa', 'concha', 'escumadeira', 'fatia', 'xicara']) {
      expect(todas.some((l) => l.includes(medida)), medida).toBe(true);
    }
  });
});

describe('leite e sucos aparecem em ml, com copo e xícara', () => {
  it.each([
    ['leite de cabra', LEITE_CABRA],
    ['leite achocolatado', LEITE_ACHOCOLATADO],
    ['suco de laranja baía', SUCO_LARANJA_BAIA],
    ['suco de laranja pera', SUCO_LARANJA_PERA],
    ['suco de laranja valência', SUCO_LARANJA_VALENCIA],
    ['suco de tangerina', SUCO_TANGERINA],
  ])('%s: unidade padrão = ml', (_nome, id) => {
    expect(specObrigatoria(id).defaultKind).toBe('ml');
  });

  it.each([
    ['leite de cabra', LEITE_CABRA],
    ['leite achocolatado', LEITE_ACHOCOLATADO],
    ['suco de laranja pera', SUCO_LARANJA_PERA],
  ])('%s: tem copo e xícara', (_nome, id) => {
    const r = rotulos(specObrigatoria(id));
    expect(r.some((l) => l.includes('copo'))).toBe(true);
    expect(r.some((l) => l.includes('xicara'))).toBe(true);
  });

  it('a densidade dos líquidos fica entre 0,9 e 1,4 g/ml (padrão 1 quando ausente)', () => {
    for (const id of [LEITE_CABRA, LEITE_ACHOCOLATADO, SUCO_LARANJA_BAIA, SUCO_LARANJA_PERA]) {
      const d = specObrigatoria(id).gramsPerMl ?? 1;
      expect(d, `TACO ${id}`).toBeGreaterThanOrEqual(0.9);
      expect(d, `TACO ${id}`).toBeLessThanOrEqual(1.4);
    }
  });
});

describe('padrões por grupo TACO', () => {
  it('há um padrão para cada um dos 15 grupos do asset', () => {
    expect(Object.keys(GROUP_DEFAULTS).sort()).toEqual([...ASSET.groups].sort());
  });

  it('todos os 591 alimentos têm medidas (próprias ou do grupo)', () => {
    expect(ASSET.foods).toHaveLength(591);
    const sem = ASSET.foods.filter((f) => specDe(f[0]) === undefined).map((f) => f[1]);
    expect(sem).toEqual([]);
  });
});

describe('validade de todas as medidas curadas', () => {
  it('há medidas curadas por alimento (FOOD_MEASURES não está vazio)', () => {
    expect(Object.keys(FOOD_MEASURES).length).toBeGreaterThan(0);
  });

  it('todo id de FOOD_MEASURES existe no asset', () => {
    const inexistentes = Object.keys(FOOD_MEASURES)
      .map(Number)
      .filter((id) => !POR_ID.has(id));
    expect(inexistentes).toEqual([]);
  });

  it('a unidade padrão é sempre unit, g ou ml', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      expect(['unit', 'g', 'ml'], nome).toContain(spec.defaultKind);
    }
  });

  it('quem é contado em unidade tem pelo menos uma medida', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      if (spec.defaultKind === 'unit') expect(spec.measures.length, nome).toBeGreaterThan(0);
    }
  });

  it('todo peso de medida é um número finito maior que zero', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      for (const m of spec.measures) {
        expect(Number.isFinite(m.grams) && m.grams > 0, `${nome}: ${m.label}`).toBe(true);
      }
    }
  });

  it('toda medida é marcada como aproximada', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      for (const m of spec.measures) expect(m.approximate, `${nome}: ${m.label}`).toBe(true);
    }
  });

  it('toda medida tem id e rótulo não vazios', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      for (const m of spec.measures) {
        expect(m.id.trim().length, nome).toBeGreaterThan(0);
        expect(m.label.trim().length, nome).toBeGreaterThan(0);
      }
    }
  });

  it('os ids das medidas não se repetem dentro do mesmo alimento ou grupo', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      const ids = spec.measures.map((m) => m.id);
      expect(new Set(ids).size, nome).toBe(ids.length);
    }
  });

  it('a densidade, quando informada, é um número finito maior que zero', () => {
    for (const [nome, spec] of TODAS_AS_SPECS) {
      if (spec.gramsPerMl !== undefined) {
        expect(Number.isFinite(spec.gramsPerMl) && spec.gramsPerMl > 0, nome).toBe(true);
      }
    }
  });
});
