import { describe, expect, it } from 'vitest';
import type { TimeZoneId } from './types';
import {
  ZERO_NUTRIENTS,
  itemTotals,
  scaleHalfUp,
  snapshotOf,
  sumNutrients,
  toDisplayKcal,
  totalsByDate,
  validateConsumedQuantity,
  validateDietGoals,
  validateFood,
  type DietGoals,
  type Food,
  type MealItem,
  type MealRecord,
  type Nutrients,
} from './nutrition';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const AGORA = '2026-12-16T12:00:00.000Z';

/** 100 g de arroz = 250 kcal, 12,5 g de proteína, 33,333 g de carboidrato, 1 mg de gordura. */
function alimento(extra: Partial<Food> = {}): Food {
  return {
    id: 'food-1',
    name: 'Arroz',
    baseQuantityMilli: 100_000,
    baseUnit: 'g',
    perBase: { energyMilliKcal: 250_000, proteinMg: 12_500, carbsMg: 33_333, fatMg: 1 },
    revision: 1,
    createdAtUtc: AGORA,
    updatedAtUtc: AGORA,
    ...extra,
  };
}

function nutrientes(energyMilliKcal: number, proteinMg = 0, carbsMg = 0, fatMg = 0): Nutrients {
  return { energyMilliKcal, proteinMg, carbsMg, fatMg };
}

function refeicao(id: string, localDate: string): MealRecord {
  return {
    id,
    mealType: 'lunch',
    occurredAtUtc: `${localDate}T15:00:00.000Z`,
    localDate,
    timeZoneId: SAO_PAULO,
    createdAtUtc: AGORA,
  };
}

function item(id: string, mealRecordId: string, totals: Nutrients): MealItem {
  return {
    id,
    mealRecordId,
    foodId: 'food-1',
    foodNameSnapshot: 'Arroz',
    baseQuantityMilliSnapshot: 100_000,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: nutrientes(250_000),
    consumedQuantityMilli: 100_000,
    totals,
  };
}

describe('scaleHalfUp: regra de três inteira com arredondamento half-up', () => {
  it('100 g = 250 kcal, 150 g dá 375 kcal (em mili-kcal)', () => {
    expect(scaleHalfUp(250_000, 100_000, 150_000)).toBe(375_000);
  });

  it('quantidade igual à porção-base devolve o próprio valor', () => {
    expect(scaleHalfUp(250_000, 100_000, 100_000)).toBe(250_000);
  });

  it('quantidade zero dá zero', () => {
    expect(scaleHalfUp(250_000, 100_000, 0)).toBe(0);
  });

  it('valor-base zero dá zero', () => {
    expect(scaleHalfUp(0, 100_000, 150_000)).toBe(0);
  });

  it('meio exato (1,5) arredonda para cima', () => {
    // floor((3 × 1000 + 1000) / 2000) = 2
    expect(scaleHalfUp(3, 2_000, 1_000)).toBe(2);
  });

  it('meio exato par (2,5) também arredonda para cima, não para o par', () => {
    // floor((5 × 1000 + 1000) / 2000) = 3
    expect(scaleHalfUp(5, 2_000, 1_000)).toBe(3);
  });

  it('fração abaixo de meio (0,333…) arredonda para baixo', () => {
    expect(scaleHalfUp(1, 3_000, 1_000)).toBe(0);
  });

  it('fração acima de meio (0,666…) arredonda para cima', () => {
    expect(scaleHalfUp(2, 3_000, 1_000)).toBe(1);
  });

  it('porção-base ímpar usa floor(Qbase/2) como meio: 1/3 ⇒ 0 e 2/3 ⇒ 1', () => {
    expect(scaleHalfUp(1, 3, 1)).toBe(0);
    expect(scaleHalfUp(2, 3, 1)).toBe(1);
  });

  it('o maior produto plausível (900 kcal/100 g × 5 kg) é exato', () => {
    expect(scaleHalfUp(900_000, 100_000, 5_000_000)).toBe(45_000_000);
  });

  it('devolve sempre inteiro', () => {
    expect(Number.isInteger(scaleHalfUp(33_333, 100_000, 77_777))).toBe(true);
  });
});

describe('snapshotOf: cópia congelada do alimento', () => {
  it('copia id, nome, porção-base, unidade e valores do alimento', () => {
    expect(snapshotOf(alimento())).toEqual({
      foodId: 'food-1',
      foodNameSnapshot: 'Arroz',
      baseQuantityMilliSnapshot: 100_000,
      baseUnitSnapshot: 'g',
      perBaseSnapshot: { energyMilliKcal: 250_000, proteinMg: 12_500, carbsMg: 33_333, fatMg: 1 },
    });
  });

  it('mudar o alimento depois não muda o snapshot já tirado', () => {
    const food = alimento();
    const snap = snapshotOf(food);

    food.name = 'Arroz integral';
    food.perBase.energyMilliKcal = 400_000;
    food.baseQuantityMilli = 50_000;

    expect(snap.foodNameSnapshot).toBe('Arroz');
    expect(snap.perBaseSnapshot.energyMilliKcal).toBe(250_000);
    expect(snap.baseQuantityMilliSnapshot).toBe(100_000);
  });
});

describe('itemTotals: totais do item a partir do snapshot', () => {
  it('aplica a fórmula half-up à energia e a cada macronutriente', () => {
    const snap = snapshotOf(alimento());

    expect(itemTotals(snap, 150_000)).toEqual({
      energyMilliKcal: 375_000,
      proteinMg: 18_750,
      carbsMg: 50_000, // 33_333 × 1,5 = 49_999,5 ⇒ 50_000
      fatMg: 2, // 1 × 1,5 = 1,5 ⇒ 2
    });
  });

  it('meio exato num macronutriente arredonda para cima (16_666,5 ⇒ 16_667)', () => {
    const snap = snapshotOf(alimento());

    expect(itemTotals(snap, 50_000).carbsMg).toBe(16_667);
  });

  it('gordura 1 mg por 100 g em 50 g dá 1 mg (0,5 ⇒ 1)', () => {
    const snap = snapshotOf(alimento());

    expect(itemTotals(snap, 50_000).fatMg).toBe(1);
  });

  it('usa os valores do snapshot, não os do catálogo atual', () => {
    const food = alimento();
    const snap = snapshotOf(food);
    food.perBase = nutrientes(999_000, 999_000, 999_000, 999_000);

    expect(itemTotals(snap, 200_000).energyMilliKcal).toBe(500_000);
  });

  it('funciona com unidade "unit" (1 unidade = 1_000)', () => {
    const ovo = snapshotOf(alimento({ baseUnit: 'unit', baseQuantityMilli: 1_000, perBase: nutrientes(70_000, 6_000, 500, 5_000) }));

    expect(itemTotals(ovo, 3_000)).toEqual(nutrientes(210_000, 18_000, 1_500, 15_000));
  });
});

describe('sumNutrients', () => {
  it('lista vazia dá zero em tudo', () => {
    expect(sumNutrients([])).toEqual(ZERO_NUTRIENTS);
  });

  it('soma energia e cada macronutriente separadamente', () => {
    expect(sumNutrients([{ totals: nutrientes(375_000, 18_750, 50_000, 2) }, { totals: nutrientes(125_000, 1, 2, 3) }])).toEqual(
      nutrientes(500_000, 18_751, 50_002, 5),
    );
  });
});

describe('totalsByDate: ingestão informada por dia local', () => {
  it('agrupa os itens pelo dia local da refeição', () => {
    const meals = [refeicao('m1', '2026-12-15'), refeicao('m2', '2026-12-16'), refeicao('m3', '2026-12-16')];
    const items = [
      item('i1', 'm1', nutrientes(100_000, 1, 2, 3)),
      item('i2', 'm2', nutrientes(200_000, 10, 20, 30)),
      item('i3', 'm3', nutrientes(50_000, 5, 5, 5)),
      item('i4', 'm3', nutrientes(1_000, 0, 0, 1)),
    ];

    expect(totalsByDate(meals, items)).toEqual({
      '2026-12-15': nutrientes(100_000, 1, 2, 3),
      '2026-12-16': nutrientes(251_000, 15, 25, 36),
    });
  });

  it('sem refeições devolve objeto vazio (dia sem refeição não aparece)', () => {
    expect(totalsByDate([], [])).toEqual({});
  });

  it('um dia só com refeição em outro dia não aparece', () => {
    const totals = totalsByDate([refeicao('m1', '2026-12-15')], [item('i1', 'm1', nutrientes(100_000))]);

    expect(Object.keys(totals)).toEqual(['2026-12-15']);
  });
});

describe('validateFood', () => {
  it('aceita um alimento válido', () => {
    expect(validateFood(alimento())).toEqual({ ok: true });
  });

  it('aceita valores nutricionais zero (ex.: água)', () => {
    expect(validateFood(alimento({ name: 'Água', baseUnit: 'ml', perBase: nutrientes(0) }))).toEqual({ ok: true });
  });

  it('recusa porção-base zero', () => {
    expect(validateFood(alimento({ baseQuantityMilli: 0 })).ok).toBe(false);
  });

  it('recusa porção-base negativa', () => {
    expect(validateFood(alimento({ baseQuantityMilli: -100_000 })).ok).toBe(false);
  });

  it('recusa porção-base não inteira', () => {
    expect(validateFood(alimento({ baseQuantityMilli: 100_000.5 })).ok).toBe(false);
  });

  it('recusa energia negativa', () => {
    expect(validateFood(alimento({ perBase: nutrientes(-1, 0, 0, 0) })).ok).toBe(false);
  });

  it('recusa proteína não inteira', () => {
    expect(validateFood(alimento({ perBase: nutrientes(250_000, 12.5, 0, 0) })).ok).toBe(false);
  });

  it('recusa carboidrato negativo', () => {
    expect(validateFood(alimento({ perBase: nutrientes(250_000, 0, -5, 0) })).ok).toBe(false);
  });

  it('recusa gordura NaN', () => {
    expect(validateFood(alimento({ perBase: nutrientes(250_000, 0, 0, Number.NaN) })).ok).toBe(false);
  });

  it('recusa nome vazio ou só espaços', () => {
    expect(validateFood(alimento({ name: '   ' })).ok).toBe(false);
  });

  it('recusa unidade desconhecida', () => {
    expect(validateFood(alimento({ baseUnit: 'kg' as Food['baseUnit'] })).ok).toBe(false);
  });

  it('aceita o maior valor plausível (900 kcal por 100 g)', () => {
    expect(validateFood(alimento({ perBase: nutrientes(900_000, 100_000, 100_000, 100_000) }))).toEqual({ ok: true });
  });

  it('recusa energia absurda por porção-base (limite máximo, D6)', () => {
    expect(validateFood(alimento({ perBase: nutrientes(1_000_000_000_000, 0, 0, 0) })).ok).toBe(false);
  });

  it('recusa porção-base absurda (limite máximo, D6)', () => {
    expect(validateFood(alimento({ baseQuantityMilli: 1_000_000_000_000 })).ok).toBe(false);
  });

  it('a recusa traz mensagens de erro', () => {
    const result = validateFood(alimento({ baseQuantityMilli: 0 }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });
});

describe('validateConsumedQuantity', () => {
  it('aceita 150 g', () => {
    expect(validateConsumedQuantity(150_000)).toEqual({ ok: true });
  });

  it('aceita 5 kg (maior quantidade plausível)', () => {
    expect(validateConsumedQuantity(5_000_000)).toEqual({ ok: true });
  });

  it('recusa zero', () => {
    expect(validateConsumedQuantity(0).ok).toBe(false);
  });

  it('recusa negativa', () => {
    expect(validateConsumedQuantity(-1_000).ok).toBe(false);
  });

  it('recusa não inteira', () => {
    expect(validateConsumedQuantity(150_000.5).ok).toBe(false);
  });

  it('recusa quantidade absurda (limite máximo, D6)', () => {
    expect(validateConsumedQuantity(1_000_000_000_000).ok).toBe(false);
  });
});

describe('validateDietGoals: metas manuais opcionais', () => {
  function metas(extra: Partial<DietGoals> = {}): DietGoals {
    return { id: 'current', updatedAtUtc: AGORA, ...extra };
  }

  it('aceita sem nenhuma meta (todas são opcionais)', () => {
    expect(validateDietGoals(metas())).toEqual({ ok: true });
  });

  it('aceita metas inteiras positivas', () => {
    expect(validateDietGoals(metas({ dailyEnergyKcal: 2000, dailyProteinG: 120, dailyCarbsG: 250, dailyFatG: 70 }))).toEqual({ ok: true });
  });

  it('aceita só uma das metas preenchida', () => {
    expect(validateDietGoals(metas({ dailyProteinG: 120 }))).toEqual({ ok: true });
  });

  it('recusa kcal negativa', () => {
    expect(validateDietGoals(metas({ dailyEnergyKcal: -100 })).ok).toBe(false);
  });

  it('recusa kcal não inteira', () => {
    expect(validateDietGoals(metas({ dailyEnergyKcal: 2000.5 })).ok).toBe(false);
  });

  it('recusa macro NaN', () => {
    expect(validateDietGoals(metas({ dailyFatG: Number.NaN })).ok).toBe(false);
  });

  it('recusa meta absurda (limite máximo)', () => {
    expect(validateDietGoals(metas({ dailyEnergyKcal: 1_000_000_000 })).ok).toBe(false);
  });
});

describe('toDisplayKcal: mili-kcal para kcal inteiras', () => {
  it('375_000 mkcal ⇒ 375 kcal', () => {
    expect(toDisplayKcal(375_000)).toBe(375);
  });

  it('meio exato arredonda para cima (375_500 ⇒ 376)', () => {
    expect(toDisplayKcal(375_500)).toBe(376);
  });

  it('abaixo de meio arredonda para baixo (375_499 ⇒ 375)', () => {
    expect(toDisplayKcal(375_499)).toBe(375);
  });

  it('zero ⇒ 0', () => {
    expect(toDisplayKcal(0)).toBe(0);
  });
});
