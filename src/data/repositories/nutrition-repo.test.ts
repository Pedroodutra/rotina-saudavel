import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import type { Food, Nutrients } from '../../domain/nutrition';
import { sumNutrients } from '../../domain/nutrition';
import { weekDates } from '../../domain/week';
import { NutritionRepository, type NewMealInput } from './nutrition-repo';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-16T12:00:00.000Z';
const DEPOIS: IsoUtc = '2026-12-16T13:00:00.000Z';
/** 12:00 em São Paulo (UTC−3) no dia 16. */
const ALMOCO_16: IsoUtc = '2026-12-16T15:00:00.000Z';

/**
 * Contrato acrescentado pela seção 5 do plano (D-E3, tabela `nutritionDays`).
 * O andaime ainda não declara estes métodos; o tipo aqui fixa o contrato esperado.
 */
type RepoComDias = NutritionRepository & {
  markDayComplete(date: LocalDate, complete: boolean, nowUtc?: IsoUtc): Promise<void>;
  completeDays(from: LocalDate, to: LocalDate): Promise<LocalDate[]>;
};

let db: RotinaDB;
let repo: NutritionRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-alimentacao-${crypto.randomUUID()}`);
  repo = new NutritionRepository(db);
});

afterEach(async () => {
  await db.delete();
});

/**
 * O tipo do andaime (`Omit<Food, ...> & { id?: string }`) mantém `id` obrigatório:
 * id novo ⇒ cria; id existente ⇒ edita.
 */
type NovoAlimento = Omit<Food, 'revision' | 'createdAtUtc' | 'updatedAtUtc'>;

function novoAlimento(extra: Partial<NovoAlimento> = {}): NovoAlimento {
  return {
    id: crypto.randomUUID(),
    name: 'Arroz',
    baseQuantityMilli: 100_000,
    baseUnit: 'g',
    perBase: { energyMilliKcal: 250_000, proteinMg: 12_500, carbsMg: 33_333, fatMg: 1 },
    ...extra,
  };
}

function refeicao(extra: Partial<NewMealInput> = {}): NewMealInput {
  return { mealType: 'lunch', occurredAtUtc: ALMOCO_16, timeZoneId: SAO_PAULO, ...extra };
}

function n(energyMilliKcal: number, proteinMg: number, carbsMg: number, fatMg: number): Nutrients {
  return { energyMilliKcal, proteinMg, carbsMg, fatMg };
}

describe('NutritionRepository: catálogo de alimentos', () => {
  it('saveFood cria o alimento com id, revisão 1 e datas', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);

    expect(food).toMatchObject({ name: 'Arroz', baseQuantityMilli: 100_000, baseUnit: 'g', revision: 1, createdAtUtc: AGORA, updatedAtUtc: AGORA });
    expect(food.id).toEqual(expect.any(String));
    expect(await db.foods.count()).toBe(1);
    expect(await db.foods.get(food.id)).toMatchObject({ name: 'Arroz', revision: 1 });
  });

  it('editar incrementa a revisão e mantém a data de criação', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);

    const editado = await repo.saveFood(novoAlimento({ id: food.id, name: 'Arroz branco' }), DEPOIS);

    expect(editado).toMatchObject({ id: food.id, name: 'Arroz branco', revision: 2, createdAtUtc: AGORA, updatedAtUtc: DEPOIS });
    expect(await db.foods.count()).toBe(1);
  });

  it('porção-base zero é recusada e nada é gravado', async () => {
    await expect(repo.saveFood(novoAlimento({ baseQuantityMilli: 0 }), AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.foods.count()).toBe(0);
  });

  it('valor nutricional não inteiro é recusado e nada é gravado', async () => {
    await expect(repo.saveFood(novoAlimento({ perBase: n(250_000, 12.5, 0, 0) }), AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.foods.count()).toBe(0);
  });

  it('valor nutricional negativo é recusado e nada é gravado', async () => {
    await expect(repo.saveFood(novoAlimento({ perBase: n(-1, 0, 0, 0) }), AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.foods.count()).toBe(0);
  });

  it('listFoods devolve os alimentos cadastrados', async () => {
    await repo.saveFood(novoAlimento(), AGORA);
    await repo.saveFood(novoAlimento({ name: 'Feijão' }), AGORA);

    expect((await repo.listFoods()).map((f) => f.name).sort()).toEqual(['Arroz', 'Feijão']);
  });

  it('arquivar tira o alimento da lista sem apagar o registro', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);

    await repo.archiveFood(food.id, DEPOIS);

    expect(await repo.listFoods()).toEqual([]);
    expect(await db.foods.get(food.id)).toMatchObject({ archivedAt: DEPOIS });
  });
});

describe('NutritionRepository: refeições e itens', () => {
  it('createMeal fixa o dia local a partir do instante e do fuso', async () => {
    // 01:30 UTC do dia 17 = 22:30 do dia 16 em São Paulo.
    const meal = await repo.createMeal(refeicao({ mealType: 'dinner', occurredAtUtc: '2026-12-17T01:30:00.000Z' }), AGORA);

    expect(meal).toMatchObject({ mealType: 'dinner', localDate: '2026-12-16', timeZoneId: SAO_PAULO, createdAtUtc: AGORA });
    expect(await db.mealRecords.get(meal.id)).toMatchObject({ localDate: '2026-12-16' });
  });

  it('aceita os quatro tipos de refeição', async () => {
    for (const mealType of ['breakfast', 'lunch', 'snack', 'dinner'] as const) {
      await repo.createMeal(refeicao({ mealType }), AGORA);
    }

    expect((await db.mealRecords.toArray()).map((m) => m.mealType).sort()).toEqual(['breakfast', 'dinner', 'lunch', 'snack']);
  });

  it('aceita refeição com nome livre', async () => {
    const meal = await repo.createMeal(refeicao({ mealType: 'other', customName: 'Pré-treino' }), AGORA);

    expect(meal).toMatchObject({ mealType: 'other', customName: 'Pré-treino' });
  });

  it('refeição de nome livre sem nome é recusada e nada é gravado', async () => {
    await expect(repo.createMeal(refeicao({ mealType: 'other', customName: '  ' }), AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.mealRecords.count()).toBe(0);
  });

  it('addItem grava o snapshot do alimento e os totais half-up (150 g de 250 kcal/100 g = 375 kcal)', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);

    const item = await repo.addItem(meal.id, food.id, 150_000);

    expect(item).toMatchObject({
      mealRecordId: meal.id,
      foodId: food.id,
      foodNameSnapshot: 'Arroz',
      baseQuantityMilliSnapshot: 100_000,
      baseUnitSnapshot: 'g',
      perBaseSnapshot: n(250_000, 12_500, 33_333, 1),
      consumedQuantityMilli: 150_000,
      totals: n(375_000, 18_750, 50_000, 2),
    });
    expect(await db.mealItems.get(item.id)).toMatchObject({ totals: n(375_000, 18_750, 50_000, 2) });
  });

  it('uma refeição aceita vários itens', async () => {
    const arrozF = await repo.saveFood(novoAlimento(), AGORA);
    const feijao = await repo.saveFood(novoAlimento({ name: 'Feijão', perBase: n(76_000, 4_800, 13_600, 500) }), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);

    await repo.addItem(meal.id, arrozF.id, 150_000);
    await repo.addItem(meal.id, feijao.id, 100_000);

    const [doDia] = await repo.mealsOn('2026-12-16');
    expect(doDia?.items.map((i) => i.foodNameSnapshot).sort()).toEqual(['Arroz', 'Feijão']);
  });

  it('quantidade zero é recusada e nenhum item é gravado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);

    await expect(repo.addItem(meal.id, food.id, 0)).rejects.not.toThrow('não implementado');

    expect(await db.mealItems.count()).toBe(0);
  });

  it('quantidade absurda é recusada (limite máximo) e nenhum item é gravado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);

    await expect(repo.addItem(meal.id, food.id, 1_000_000_000_000)).rejects.not.toThrow('não implementado');

    expect(await db.mealItems.count()).toBe(0);
  });

  it('item de alimento inexistente é recusado', async () => {
    const meal = await repo.createMeal(refeicao(), AGORA);

    await expect(repo.addItem(meal.id, 'nao-existe', 100_000)).rejects.not.toThrow('não implementado');

    expect(await db.mealItems.count()).toBe(0);
  });

  it('item em refeição inexistente é recusado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);

    await expect(repo.addItem('nao-existe', food.id, 100_000)).rejects.not.toThrow('não implementado');

    expect(await db.mealItems.count()).toBe(0);
  });

  it('editar o alimento no catálogo não muda o item já registrado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const item = await repo.addItem(meal.id, food.id, 150_000);

    await repo.saveFood(novoAlimento({ id: food.id, name: 'Arroz integral', perBase: n(400_000, 1, 1, 1) }), DEPOIS);

    const [doDia] = await repo.mealsOn('2026-12-16');
    expect(doDia?.items[0]).toMatchObject({ id: item.id, foodNameSnapshot: 'Arroz', totals: n(375_000, 18_750, 50_000, 2) });
  });

  it('mudar a quantidade recalcula pelo snapshot, não pelo catálogo editado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const item = await repo.addItem(meal.id, food.id, 150_000);
    await repo.saveFood(novoAlimento({ id: food.id, perBase: n(400_000, 1, 1, 1) }), DEPOIS);

    const atualizado = await repo.updateItemQuantity(item.id, 200_000);

    expect(atualizado).toMatchObject({ consumedQuantityMilli: 200_000, perBaseSnapshot: n(250_000, 12_500, 33_333, 1), totals: n(500_000, 25_000, 66_666, 2) });
    expect(await db.mealItems.get(item.id)).toMatchObject({ consumedQuantityMilli: 200_000, totals: n(500_000, 25_000, 66_666, 2) });
  });

  it('o recálculo continua valendo depois que o alimento é arquivado', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const item = await repo.addItem(meal.id, food.id, 150_000);
    await repo.archiveFood(food.id, DEPOIS);

    const atualizado = await repo.updateItemQuantity(item.id, 50_000);

    expect(atualizado.totals.energyMilliKcal).toBe(125_000);
  });

  it('nova quantidade inválida é recusada e o item fica como estava', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const item = await repo.addItem(meal.id, food.id, 150_000);

    await expect(repo.updateItemQuantity(item.id, -1)).rejects.not.toThrow('não implementado');

    expect(await db.mealItems.get(item.id)).toMatchObject({ consumedQuantityMilli: 150_000, totals: { energyMilliKcal: 375_000 } });
  });

  it('remover um item não apaga a refeição nem os outros itens', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const primeiro = await repo.addItem(meal.id, food.id, 150_000);
    const segundo = await repo.addItem(meal.id, food.id, 50_000);

    await repo.removeItem(primeiro.id);

    expect(await db.mealRecords.get(meal.id)).toBeDefined();
    expect((await db.mealItems.toArray()).map((i) => i.id)).toEqual([segundo.id]);
  });

  it('remover o último item mantém a refeição', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const item = await repo.addItem(meal.id, food.id, 150_000);

    await repo.removeItem(item.id);

    const doDia = await repo.mealsOn('2026-12-16');
    expect(doDia).toHaveLength(1);
    expect(doDia[0]?.items).toEqual([]);
  });

  it('deleteMeal apaga a refeição e os itens dela', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    const outra = await repo.createMeal(refeicao({ mealType: 'dinner' }), AGORA);
    await repo.addItem(meal.id, food.id, 150_000);
    const daOutra = await repo.addItem(outra.id, food.id, 100_000);

    await repo.deleteMeal(meal.id);

    expect(await db.mealRecords.get(meal.id)).toBeUndefined();
    expect((await db.mealItems.toArray()).map((i) => i.id)).toEqual([daOutra.id]);
  });

  it('mealsOn traz só as refeições do dia local pedido', async () => {
    await repo.createMeal(refeicao(), AGORA);
    await repo.createMeal(refeicao({ occurredAtUtc: '2026-12-15T15:00:00.000Z' }), AGORA);

    const doDia = await repo.mealsOn('2026-12-16');

    expect(doDia.map((m) => m.meal.localDate)).toEqual(['2026-12-16']);
  });
});

describe('NutritionRepository: totais do dia e da semana', () => {
  it('totalsBetween soma por dia local e não lista dia sem refeição', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const m14 = await repo.createMeal(refeicao({ occurredAtUtc: '2026-12-14T15:00:00.000Z' }), AGORA);
    const m16a = await repo.createMeal(refeicao(), AGORA);
    const m16b = await repo.createMeal(refeicao({ mealType: 'dinner', occurredAtUtc: '2026-12-16T23:00:00.000Z' }), AGORA);
    await repo.addItem(m14.id, food.id, 100_000);
    await repo.addItem(m16a.id, food.id, 150_000);
    await repo.addItem(m16b.id, food.id, 50_000);

    expect(await repo.totalsBetween('2026-12-14', '2026-12-20')).toEqual({
      '2026-12-14': n(250_000, 12_500, 33_333, 1),
      '2026-12-16': n(500_000, 25_000, 66_667, 3),
    });
  });

  it('totalsBetween inclui as duas pontas e exclui o que está fora', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    for (const dia of ['2026-12-13', '2026-12-14', '2026-12-20', '2026-12-21']) {
      const meal = await repo.createMeal(refeicao({ occurredAtUtc: `${dia}T15:00:00.000Z` }), AGORA);
      await repo.addItem(meal.id, food.id, 100_000);
    }

    expect(Object.keys(await repo.totalsBetween('2026-12-14', '2026-12-20')).sort()).toEqual(['2026-12-14', '2026-12-20']);
  });

  it('total da semana (segunda a domingo) é a soma dos dias da semana', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    for (const dia of ['2026-12-13', '2026-12-14', '2026-12-17', '2026-12-20']) {
      const meal = await repo.createMeal(refeicao({ occurredAtUtc: `${dia}T15:00:00.000Z` }), AGORA);
      await repo.addItem(meal.id, food.id, 100_000);
    }
    const semana = weekDates('2026-12-16');

    const porDia = await repo.totalsBetween(semana[0] as LocalDate, semana[6] as LocalDate);
    const total = sumNutrients(Object.values(porDia).map((totals) => ({ totals })));

    expect(total.energyMilliKcal).toBe(750_000);
  });
});

describe('NutritionRepository: modelos de refeição', () => {
  it('salvar a refeição como modelo copia o tipo, os snapshots e as quantidades', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao({ mealType: 'breakfast' }), AGORA);
    await repo.addItem(meal.id, food.id, 150_000);

    const modelo = await repo.saveMealAsTemplate(meal.id, 'Café padrão', DEPOIS);

    expect(modelo).toMatchObject({ name: 'Café padrão', mealType: 'breakfast', createdAtUtc: DEPOIS });
    expect(modelo.items).toEqual([
      {
        foodId: food.id,
        foodNameSnapshot: 'Arroz',
        baseQuantityMilliSnapshot: 100_000,
        baseUnitSnapshot: 'g',
        perBaseSnapshot: n(250_000, 12_500, 33_333, 1),
        defaultQuantityMilli: 150_000,
      },
    ]);
    expect(await repo.listTemplates()).toHaveLength(1);
  });

  it('modelo com nome vazio é recusado e nada é gravado', async () => {
    const meal = await repo.createMeal(refeicao(), AGORA);

    await expect(repo.saveMealAsTemplate(meal.id, '  ', DEPOIS)).rejects.not.toThrow('não implementado');

    expect(await db.mealTemplates.count()).toBe(0);
  });

  it('registrar o modelo com um toque cria a refeição e os itens com os mesmos totais', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao({ mealType: 'breakfast' }), AGORA);
    await repo.addItem(meal.id, food.id, 150_000);
    const modelo = await repo.saveMealAsTemplate(meal.id, 'Café padrão', DEPOIS);

    const novo = await repo.logTemplate(modelo.id, '2026-12-17T10:00:00.000Z', SAO_PAULO);

    expect(novo.meal).toMatchObject({ mealType: 'breakfast', localDate: '2026-12-17', timeZoneId: SAO_PAULO });
    expect(novo.items).toHaveLength(1);
    expect(novo.items[0]).toMatchObject({ mealRecordId: novo.meal.id, consumedQuantityMilli: 150_000, totals: n(375_000, 18_750, 50_000, 2) });
    expect(await repo.mealsOn('2026-12-17')).toHaveLength(1);
  });

  it('registrar o modelo usa o snapshot do modelo mesmo depois de editar o alimento', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    await repo.addItem(meal.id, food.id, 150_000);
    const modelo = await repo.saveMealAsTemplate(meal.id, 'Almoço', DEPOIS);
    await repo.saveFood(novoAlimento({ id: food.id, perBase: n(400_000, 1, 1, 1) }), DEPOIS);

    const novo = await repo.logTemplate(modelo.id, '2026-12-17T15:00:00.000Z', SAO_PAULO);

    expect(novo.items[0]?.totals.energyMilliKcal).toBe(375_000);
  });

  it('refeição e itens do modelo entram na mesma transação: falha nos itens não deixa refeição solta', async () => {
    const food = await repo.saveFood(novoAlimento(), AGORA);
    const meal = await repo.createMeal(refeicao(), AGORA);
    await repo.addItem(meal.id, food.id, 150_000);
    const modelo = await repo.saveMealAsTemplate(meal.id, 'Almoço', DEPOIS);
    db.mealItems.hook('creating', () => {
      throw new Error('falha injetada');
    });

    await expect(repo.logTemplate(modelo.id, '2026-12-17T15:00:00.000Z', SAO_PAULO)).rejects.toThrow('falha injetada');

    expect(await db.mealRecords.count()).toBe(1);
    expect(await db.mealItems.count()).toBe(1);
  });
});

describe('NutritionRepository: metas manuais opcionais', () => {
  it('sem metas salvas, getGoals devolve undefined (o app não sugere valores)', async () => {
    expect(await repo.getGoals()).toBeUndefined();
  });

  it('saveGoals grava as metas informadas', async () => {
    await repo.saveGoals({ dailyEnergyKcal: 2000, dailyProteinG: 120 }, AGORA);

    expect(await repo.getGoals()).toMatchObject({ id: 'current', dailyEnergyKcal: 2000, dailyProteinG: 120, updatedAtUtc: AGORA });
  });

  it('as metas não preenchidas continuam vazias, sem valor sugerido', async () => {
    await repo.saveGoals({ dailyProteinG: 120 }, AGORA);

    const metas = await repo.getGoals();
    expect(metas?.dailyEnergyKcal).toBeUndefined();
    expect(metas?.dailyCarbsG).toBeUndefined();
    expect(metas?.dailyFatG).toBeUndefined();
  });

  it('salvar com todos os campos vazios remove as metas', async () => {
    await repo.saveGoals({ dailyEnergyKcal: 2000 }, AGORA);

    await repo.saveGoals({}, DEPOIS);

    expect(await repo.getGoals()).toBeUndefined();
  });

  it('meta negativa é recusada e nada é gravado', async () => {
    await expect(repo.saveGoals({ dailyEnergyKcal: -1 }, AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.dietGoals.count()).toBe(0);
  });

  it('meta não inteira é recusada e as metas anteriores ficam', async () => {
    await repo.saveGoals({ dailyEnergyKcal: 2000 }, AGORA);

    await expect(repo.saveGoals({ dailyEnergyKcal: 2000.5 }, DEPOIS)).rejects.not.toThrow('não implementado');

    expect(await repo.getGoals()).toMatchObject({ dailyEnergyKcal: 2000, updatedAtUtc: AGORA });
  });
});

describe('NutritionRepository: dia completo (nutritionDays, D-E3)', () => {
  it('sem marcação, nenhum dia é completo (silêncio não é fato)', async () => {
    const dias = repo as RepoComDias;

    expect(await dias.completeDays('2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('marcar dia completo grava o registro com a data da marcação', async () => {
    const dias = repo as RepoComDias;

    await dias.markDayComplete('2026-12-16', true, AGORA);

    expect(await db.nutritionDays.get('2026-12-16')).toMatchObject({ localDate: '2026-12-16', complete: true });
    expect(await dias.completeDays('2026-12-14', '2026-12-20')).toEqual(['2026-12-16']);
  });

  it('completeDays devolve só os dias marcados dentro do intervalo, em ordem', async () => {
    const dias = repo as RepoComDias;
    for (const d of ['2026-12-20', '2026-12-13', '2026-12-14', '2026-12-21', '2026-12-16']) {
      await dias.markDayComplete(d, true, AGORA);
    }

    expect(await dias.completeDays('2026-12-14', '2026-12-20')).toEqual(['2026-12-14', '2026-12-16', '2026-12-20']);
  });

  it('desmarcar tira o dia da lista de completos', async () => {
    const dias = repo as RepoComDias;
    await dias.markDayComplete('2026-12-16', true, AGORA);

    await dias.markDayComplete('2026-12-16', false, DEPOIS);

    expect(await dias.completeDays('2026-12-14', '2026-12-20')).toEqual([]);
    expect(await db.nutritionDays.count()).toBeLessThanOrEqual(1);
  });

  it('marcar duas vezes o mesmo dia não duplica', async () => {
    const dias = repo as RepoComDias;

    await dias.markDayComplete('2026-12-16', true, AGORA);
    await dias.markDayComplete('2026-12-16', true, DEPOIS);

    expect(await db.nutritionDays.count()).toBe(1);
  });

  it('data inválida é recusada e nada é gravado', async () => {
    const dias = repo as RepoComDias;

    await expect(dias.markDayComplete('16/12/2026', true, AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.nutritionDays.count()).toBe(0);
  });
});
