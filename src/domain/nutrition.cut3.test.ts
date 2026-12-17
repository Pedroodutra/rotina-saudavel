import { describe, expect, it } from 'vitest';
import { itemTotals, scaleHalfUp, type FoodSnapshot } from './nutrition';

/**
 * T-303 (H16, D3-3): `itemTotals` com fibra e sódio opcionais.
 * Escala `fiberMg`/`sodiumMg` pela mesma regra half-up quando existem no snapshot,
 * e não cria esses campos quando não existem (alimentos próprios do corte 2).
 */

const ARROZ_TACO: FoodSnapshot = {
  foodId: 'taco:3',
  foodNameSnapshot: 'Arroz, tipo 1, cozido',
  baseQuantityMilliSnapshot: 100_000,
  baseUnitSnapshot: 'g',
  perBaseSnapshot: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200, fiberMg: 1_600, sodiumMg: 1 },
};

const OVO_TACO: FoodSnapshot = {
  foodId: 'taco:488',
  foodNameSnapshot: 'Ovo, de galinha, inteiro, cozido/10minutos',
  baseQuantityMilliSnapshot: 100_000,
  baseUnitSnapshot: 'g',
  perBaseSnapshot: { energyMilliKcal: 146_000, proteinMg: 13_300, carbsMg: 600, fatMg: 9_500, sodiumMg: 146 },
};

/** Alimento próprio do corte 2: sem fibra nem sódio. */
const PROPRIO: FoodSnapshot = {
  foodId: 'f1',
  foodNameSnapshot: 'Bolo da vó',
  baseQuantityMilliSnapshot: 1_000,
  baseUnitSnapshot: 'unit',
  perBaseSnapshot: { energyMilliKcal: 250_000, proteinMg: 4_000, carbsMg: 35_000, fatMg: 10_000 },
};

describe('itemTotals no corte 3: fibra e sódio', () => {
  it('escala a fibra quando ela existe (arroz, 150 g ⇒ 2,4 g de fibra)', () => {
    expect(itemTotals(ARROZ_TACO, 150_000).fiberMg).toBe(2_400);
  });

  it('escala o sódio quando ele existe (ovo, 120 g ⇒ 175 mg)', () => {
    expect(itemTotals(OVO_TACO, 120_000).sodiumMg).toBe(175);
  });

  it('fibra e sódio usam o mesmo scaleHalfUp dos macros (146 mg × 125 g = 182,5 ⇒ 183)', () => {
    expect(itemTotals(OVO_TACO, 125_000).sodiumMg).toBe(scaleHalfUp(146, 100_000, 125_000));
    expect(itemTotals(OVO_TACO, 125_000).sodiumMg).toBe(183);
  });

  it('o aceite do ovo (120 g) grava os nutrientes de 120 g, com o sódio', () => {
    expect(itemTotals(OVO_TACO, 120_000)).toEqual({
      energyMilliKcal: 175_200,
      proteinMg: 15_960,
      carbsMg: 720,
      fatMg: 11_400,
      sodiumMg: 175,
    });
  });

  it('o arroz (100 g) grava 128 kcal, 2,5/28,1/0,2 g, 1,6 g de fibra e 1 mg de sódio', () => {
    expect(itemTotals(ARROZ_TACO, 100_000)).toEqual({
      energyMilliKcal: 128_000,
      proteinMg: 2_500,
      carbsMg: 28_100,
      fatMg: 200,
      fiberMg: 1_600,
      sodiumMg: 1,
    });
  });

  it('sem fibra no snapshot, o total não ganha o campo fiberMg', () => {
    expect(itemTotals(OVO_TACO, 120_000)).not.toHaveProperty('fiberMg');
  });

  it('alimento próprio do corte 2 continua com só os 4 campos', () => {
    expect(Object.keys(itemTotals(PROPRIO, 2_000)).sort()).toEqual(['carbsMg', 'energyMilliKcal', 'fatMg', 'proteinMg']);
  });

  it('fibra ou sódio zero no snapshot continuam no total como 0', () => {
    const semSodio: FoodSnapshot = { ...ARROZ_TACO, perBaseSnapshot: { ...ARROZ_TACO.perBaseSnapshot, sodiumMg: 0 } };
    expect(itemTotals(semSodio, 100_000).sodiumMg).toBe(0);
  });
});
