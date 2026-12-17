import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MealTemplateItem } from '../../domain/nutrition';
import { RotinaDB } from '../db';
import { MealScheduleRepository, type NewMealSchedule } from './meal-schedule-repo';
import { ProfileRepository } from './profile-repo';

/**
 * T-320 (H22), sugestão da Sentinela (onda 2): o horário de refeição aceita no máximo
 * 3 lembretes e só itens planejados com quantidade inteira > 0 (milésimos). A regra fica
 * também no repositório, para valer fora da tela (ex.: edição futura, importação).
 * Nenhum horário é gravado quando a regra recusa.
 */

const AGORA = '2026-12-17T11:00:00.000Z';

function item(defaultQuantityMilli: number): MealTemplateItem {
  return {
    foodId: 'f-arroz',
    foodNameSnapshot: 'Arroz',
    baseQuantityMilliSnapshot: 100_000,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 },
    defaultQuantityMilli,
  };
}

function almoco(extra: Partial<NewMealSchedule> = {}): NewMealSchedule {
  return {
    mealType: 'lunch',
    label: 'Almoço',
    plannedItems: [item(100_000)],
    remindersMinutesBefore: [15, 5, 0],
    rule: { type: 'daily', times: ['12:30'] },
    ...extra,
  };
}

let db: RotinaDB;
let repo: MealScheduleRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-refeicoes-limites-${crypto.randomUUID()}`);
  repo = new MealScheduleRepository(db);
  await new ProfileRepository(db).confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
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

describe('lembretes: no máximo 3', () => {
  it('3 lembretes (15, 5, 0) são aceitos', async () => {
    const salvo = await repo.save(almoco(), AGORA);
    expect(salvo.remindersMinutesBefore).toEqual([15, 5, 0]);
  });

  it('4 lembretes ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.save(almoco({ remindersMinutesBefore: [30, 15, 5, 0] }), AGORA));
  });

  it('4 lembretes ⇒ nada gravado (nem o plano de recorrência)', async () => {
    await repo.save(almoco({ remindersMinutesBefore: [30, 15, 5, 0] }), AGORA).catch(() => undefined);
    expect(await db.mealSchedules.count()).toBe(0);
    expect(await db.recurrencePlans.count()).toBe(0);
  });

  it('editar um horário existente para 4 lembretes ⇒ rejeita e mantém os 3', async () => {
    const salvo = await repo.save(almoco(), AGORA);
    await rejeitaPelaRegra(repo.save({ ...almoco({ remindersMinutesBefore: [30, 15, 5, 0] }), id: salvo.id }, AGORA));
    expect((await db.mealSchedules.get(salvo.id))?.remindersMinutesBefore).toEqual([15, 5, 0]);
  });
});

describe('itens planejados: quantidade > 0', () => {
  it.each([0, -100_000, 2.5])('quantidade %d ⇒ rejeita', async (quantidade) => {
    await rejeitaPelaRegra(repo.save(almoco({ plannedItems: [item(100_000), item(quantidade)] }), AGORA));
  });

  it('quantidade 0 ⇒ nada gravado', async () => {
    await repo.save(almoco({ plannedItems: [item(0)] }), AGORA).catch(() => undefined);
    expect(await db.mealSchedules.count()).toBe(0);
  });

  it('sem itens planejados continua aceito (só o horário)', async () => {
    const salvo = await repo.save(almoco({ plannedItems: [] }), AGORA);
    expect(salvo.plannedItems).toEqual([]);
  });
});
