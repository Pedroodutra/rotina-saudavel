import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type EffectiveMeal, type MealSchedule } from '../../domain/meal-schedule';
import type { MealTemplateItem, MealType } from '../../domain/nutrition';
import type { IsoUtc, LocalDate, LocalTime, RecurrencePlan, TimeZoneId } from '../../domain/types';
import { RotinaDB } from '../db';
import { MealScheduleRepository, type NewMealSchedule } from './meal-schedule-repo';
import { ProfileRepository } from './profile-repo';

/**
 * T-318 (H22/H23, D3-13, D3-15): refeições com horário, camada de dados.
 * - `save` = `RecurrencePlan` (`moduleType: 'meal'`, fuso do perfil) + `MealSchedule`
 *   numa transação; com `id` existente, edita os dois.
 * - `archive` tira o horário do dia (e da lista).
 * - `day(data)` = `effectiveMeals` com as ocorrências do dia e os estados gravados.
 * - "Já comi" (`markEaten`) grava `MealRecord` (`mealScheduleId`, itens planejados
 *   e os das juntadas, com `mergedScheduleIds`) + estado 'eaten'; idempotente.
 * - `postpone` (+N min ou fim do treino) e `mergeIntoNext` gravam o estado do dia.
 * Contratos inferidos: "+N min" conta a partir do horário efetivo da refeição, mas
 * nunca de antes de agora (refeição atrasada ⇒ agora + N); juntar sem próxima
 * pendente ⇒ rejeita; `list()` não traz arquivados.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
/** Quinta-feira. */
const DIA: LocalDate = '2026-12-17';
/** Sábado. */
const SABADO: LocalDate = '2026-12-19';

/** Hora local de São Paulo (UTC−3, sem horário de verão) em 17/12/2026 → UTC. */
function sp(hhmm: LocalTime, dia = 17): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, dia, (h ?? 0) + 3, m ?? 0)).toISOString();
}

const AGORA = sp('08:00');

function item(nome: string, gramas: number): MealTemplateItem {
  return {
    foodId: `f-${nome}`,
    foodNameSnapshot: nome,
    baseQuantityMilliSnapshot: 100_000,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: { energyMilliKcal: 100_000, proteinMg: 1_000, carbsMg: 1_000, fatMg: 1_000 },
    defaultQuantityMilli: gramas * 1_000,
  };
}

function novo(label: string, mealType: MealType, hora: LocalTime, itens: MealTemplateItem[]): NewMealSchedule {
  return {
    mealType,
    label,
    plannedItems: itens,
    remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
    rule: { type: 'daily', times: [hora] },
  };
}

let db: RotinaDB;
let repo: MealScheduleRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-refeicoes-horario-${crypto.randomUUID()}`);
  repo = new MealScheduleRepository(db);
  await new ProfileRepository(db).confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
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

async function quatroRefeicoes(): Promise<Record<'cafe' | 'almoco' | 'lanche' | 'jantar', MealSchedule>> {
  return {
    cafe: await repo.save(novo('Café da manhã', 'breakfast', '07:00', [item('Pão', 50)]), AGORA),
    almoco: await repo.save(novo('Almoço', 'lunch', '12:30', [item('Arroz', 150), item('Feijão', 100)]), AGORA),
    lanche: await repo.save(novo('Lanche', 'snack', '16:00', [item('Banana', 90)]), AGORA),
    jantar: await repo.save(novo('Jantar', 'dinner', '20:00', [item('Sopa', 300)]), AGORA),
  };
}

function de(meals: EffectiveMeal[], id: string): EffectiveMeal {
  const m = meals.find((x) => x.schedule.id === id);
  if (!m) throw new Error(`refeição ${id} fora do dia`);
  return m;
}

async function sessaoEmAndamento(id: string, inicio: IsoUtc): Promise<void> {
  await db.workoutSessions.add({
    id,
    planId: 'plano',
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `plano#${id}`,
    status: 'in_progress',
    startedAtUtc: inicio,
  });
}

describe('save: plano de recorrência + horário numa transação', () => {
  it('grava o horário com um plano de recorrência de refeição', async () => {
    const s = await repo.save(novo('Almoço', 'lunch', '12:30', [item('Arroz', 150)]), AGORA);
    const plano = await db.recurrencePlans.get(s.recurrencePlanId);
    expect(plano).toMatchObject({ moduleType: 'meal', rule: { type: 'daily', times: ['12:30'] }, enabled: true });
    expect(await db.mealSchedules.get(s.id)).toEqual(s);
  });

  it('o plano usa o fuso do perfil', async () => {
    const s = await repo.save(novo('Almoço', 'lunch', '12:30', []), AGORA);
    expect((await db.recurrencePlans.get(s.recurrencePlanId))?.timeZoneId).toBe(SP);
  });

  it('o horário guarda tipo, nome, itens planejados, lembretes e as datas', async () => {
    const s = await repo.save(novo('Almoço', 'lunch', '12:30', [item('Arroz', 150)]), AGORA);
    expect(s).toMatchObject({
      mealType: 'lunch',
      label: 'Almoço',
      plannedItems: [item('Arroz', 150)],
      remindersMinutesBefore: [15, 5, 0],
      createdAtUtc: AGORA,
      updatedAtUtc: AGORA,
    });
    expect(s.archivedAt).toBeUndefined();
  });

  it('list() devolve o horário com o seu plano', async () => {
    const s = await repo.save(novo('Almoço', 'lunch', '12:30', []), AGORA);
    const lista = await repo.list();
    expect(lista).toHaveLength(1);
    expect(lista[0]?.schedule).toEqual(s);
    expect(lista[0]?.plan.id).toBe(s.recurrencePlanId);
  });

  it('falha ao gravar o horário ⇒ o plano de recorrência também não fica', async () => {
    db.mealSchedules.hook('creating', () => {
      throw new Error('falha injetada');
    });
    await expect(repo.save(novo('Almoço', 'lunch', '12:30', []), AGORA)).rejects.toThrow(/falha injetada/);
    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.mealSchedules.count()).toBe(0);
  });

  it('regra inválida (sem horário) ⇒ rejeita e nada é gravado', async () => {
    const invalido: NewMealSchedule = { ...novo('Almoço', 'lunch', '12:30', []), rule: { type: 'daily', times: [] } };
    await rejeitaPelaRegra(repo.save(invalido, AGORA));
    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.mealSchedules.count()).toBe(0);
  });

  it('editar (mesmo id) muda o horário e o plano, sem criar outros', async () => {
    const s = await repo.save(novo('Almoço', 'lunch', '12:30', []), AGORA);
    const depois = sp('09:00');
    const editado = await repo.save({ ...novo('Almoço cedo', 'lunch', '11:45', []), id: s.id }, depois);
    expect(editado.id).toBe(s.id);
    expect(editado.recurrencePlanId).toBe(s.recurrencePlanId);
    expect(editado).toMatchObject({ label: 'Almoço cedo', createdAtUtc: AGORA, updatedAtUtc: depois });
    expect((await db.recurrencePlans.get(s.recurrencePlanId))?.rule).toEqual({ type: 'daily', times: ['11:45'] });
    expect(await db.mealSchedules.count()).toBe(1);
    expect(await db.recurrencePlans.count()).toBe(1);
  });
});

describe('archive', () => {
  it('o horário arquivado some do dia', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.archive(almoco.id, sp('09:00'));
    expect((await repo.day(DIA)).map((m) => m.schedule.id)).not.toContain(almoco.id);
  });

  it('o horário arquivado guarda a data e sai da lista', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.archive(almoco.id, sp('09:00'));
    expect((await db.mealSchedules.get(almoco.id))?.archivedAt).toBe(sp('09:00'));
    expect((await repo.list()).map((x) => x.schedule.id)).not.toContain(almoco.id);
  });
});

describe('day(): refeições do dia', () => {
  it('lista as refeições na ordem do horário, todas pendentes', async () => {
    const { cafe, almoco, lanche, jantar } = await quatroRefeicoes();
    const meals = await repo.day(DIA);
    expect(meals.map((m) => m.schedule.id)).toEqual([cafe.id, almoco.id, lanche.id, jantar.id]);
    expect(meals.every((m) => m.state === 'pending')).toBe(true);
  });

  it('o horário efetivo é o do plano no fuso do perfil (12:30 em São Paulo)', async () => {
    const { almoco } = await quatroRefeicoes();
    expect(de(await repo.day(DIA), almoco.id).dueAtUtc).toBe(sp('12:30'));
  });

  it('respeita os dias da semana da regra', async () => {
    const s = await repo.save(
      { ...novo('Almoço', 'lunch', '12:30', []), rule: { type: 'weekly_days', days: [1, 2, 3, 4, 5], times: ['12:30'] } },
      AGORA,
    );
    expect((await repo.day(DIA)).map((m) => m.schedule.id)).toEqual([s.id]);
    expect(await repo.day(SABADO)).toEqual([]);
  });

  it('sem horários cadastrados, o dia é vazio', async () => {
    expect(await repo.day(DIA)).toEqual([]);
  });

  it('o estado de um dia não vaza para o dia seguinte', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.markEaten(almoco.id, DIA, sp('12:40'));
    expect(de(await repo.day('2026-12-18'), almoco.id).state).toBe('pending');
  });
});

describe('"Já comi" (markEaten)', () => {
  it('grava a refeição ligada ao horário, com o tipo e o dia', async () => {
    const { almoco } = await quatroRefeicoes();
    const record = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    expect(record).toMatchObject({ mealScheduleId: almoco.id, mealType: 'lunch', localDate: DIA, timeZoneId: SP });
    expect(await db.mealRecords.get(record.id)).toBeDefined();
  });

  it('grava os itens planejados com as quantidades do horário', async () => {
    const { almoco } = await quatroRefeicoes();
    const record = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    const itens = await db.mealItems.where('mealRecordId').equals(record.id).toArray();
    expect(itens.map((i) => [i.foodNameSnapshot, i.consumedQuantityMilli]).sort()).toEqual([
      ['Arroz', 150_000],
      ['Feijão', 100_000],
    ]);
  });

  it('os itens gravados têm os totais calculados (150 g de 100 kcal/100 g = 150 kcal)', async () => {
    const { almoco } = await quatroRefeicoes();
    const record = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    const arroz = (await db.mealItems.where('mealRecordId').equals(record.id).toArray()).find(
      (i) => i.foodNameSnapshot === 'Arroz',
    );
    expect(arroz?.totals.energyMilliKcal).toBe(150_000);
  });

  it('marca a refeição como comida no dia', async () => {
    const { almoco } = await quatroRefeicoes();
    const record = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    expect(de(await repo.day(DIA), almoco.id).state).toBe('eaten');
    const [estado] = await db.mealDayStatus.toArray();
    expect(estado).toMatchObject({ scheduleId: almoco.id, localDate: DIA, state: 'eaten', mealRecordId: record.id });
  });

  it('duplo toque: uma refeição só, e devolve a mesma', async () => {
    const { almoco } = await quatroRefeicoes();
    const primeira = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    const segunda = await repo.markEaten(almoco.id, DIA, sp('12:41'));
    expect(segunda.id).toBe(primeira.id);
    expect(await db.mealRecords.count()).toBe(1);
    expect(await db.mealItems.count()).toBe(2);
    expect(await db.mealDayStatus.count()).toBe(1);
  });

  it('dois toques ao mesmo tempo também não duplicam', async () => {
    const { almoco } = await quatroRefeicoes();
    await Promise.all([repo.markEaten(almoco.id, DIA, sp('12:40')), repo.markEaten(almoco.id, DIA, sp('12:40'))]);
    expect(await db.mealRecords.count()).toBe(1);
  });

  it('horário que não existe ⇒ rejeita e nada é gravado', async () => {
    await rejeitaPelaRegra(repo.markEaten('nao-existe', DIA, sp('12:40')));
    expect(await db.mealRecords.count()).toBe(0);
  });

  it('refeição adiada pode ser marcada como comida depois', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:16'));
    await repo.markEaten(almoco.id, DIA, sp('13:05'));
    expect(de(await repo.day(DIA), almoco.id).state).toBe('eaten');
    expect(await db.mealDayStatus.count()).toBe(1);
  });
});

describe('"Mais tarde" e "Deixar para depois" (postpone)', () => {
  it('"Mais tarde" às 12:16: o almoço das 12:30 passa para 13:00', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:16'));
    expect(de(await repo.day(DIA), almoco.id)).toMatchObject({ state: 'postponed', dueAtUtc: sp('13:00'), afterWorkout: false });
  });

  it('adiar de novo soma a partir do horário já adiado (13:00 + 30 = 13:30)', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:16'));
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:50'));
    expect(de(await repo.day(DIA), almoco.id).dueAtUtc).toBe(sp('13:30'));
    expect(await db.mealDayStatus.count()).toBe(1);
  });

  it('+60 min durante o treino: 12:30 passa para 13:30', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 60 }, sp('12:20'));
    expect(de(await repo.day(DIA), almoco.id).dueAtUtc).toBe(sp('13:30'));
  });

  it('refeição já atrasada: +30 min conta a partir de agora', async () => {
    const { almoco } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:40'));
    expect(de(await repo.day(DIA), almoco.id).dueAtUtc).toBe(sp('13:10'));
  });

  it('adiar uma refeição não mexe nas outras', async () => {
    const { almoco, lanche } = await quatroRefeicoes();
    await repo.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:16'));
    expect(de(await repo.day(DIA), lanche.id)).toMatchObject({ state: 'pending', dueAtUtc: sp('16:00') });
  });

  it('aceite H23: treino em andamento às 12:20, almoço 12:30, "depois do treino" ⇒ sem horário até o treino acabar', async () => {
    const { almoco } = await quatroRefeicoes();
    await sessaoEmAndamento('ws1', sp('12:20'));
    await repo.postpone(almoco.id, DIA, { afterWorkoutSessionId: 'ws1' }, sp('12:20'));
    expect(de(await repo.day(DIA), almoco.id)).toMatchObject({ state: 'postponed', afterWorkout: true, dueAtUtc: undefined });
  });

  it('aceite H23: quando o treino termina, o horário do almoço é o fim do treino', async () => {
    const { almoco } = await quatroRefeicoes();
    await sessaoEmAndamento('ws1', sp('12:20'));
    await repo.postpone(almoco.id, DIA, { afterWorkoutSessionId: 'ws1' }, sp('12:20'));
    await db.workoutSessions.update('ws1', { status: 'completed', endedAtUtc: sp('13:10') });
    expect(de(await repo.day(DIA), almoco.id)).toMatchObject({ afterWorkout: true, dueAtUtc: sp('13:10') });
  });

  it('o estado guarda a sessão do treino', async () => {
    const { almoco } = await quatroRefeicoes();
    await sessaoEmAndamento('ws1', sp('12:20'));
    await repo.postpone(almoco.id, DIA, { afterWorkoutSessionId: 'ws1' }, sp('12:20'));
    const [estado] = await db.mealDayStatus.toArray();
    expect(estado).toMatchObject({ scheduleId: almoco.id, localDate: DIA, state: 'postponed', afterWorkoutSessionId: 'ws1' });
  });
});

describe('"Juntar com a próxima" (mergeIntoNext)', () => {
  it('aceite H23: lanche + jantar ⇒ resta só "Jantar (com lanche)" pendente', async () => {
    const { lanche, jantar } = await quatroRefeicoes();
    await repo.mergeIntoNext(lanche.id, DIA, sp('15:50'));
    const meals = await repo.day(DIA);
    expect(de(meals, lanche.id).state).toBe('merged');
    expect(de(meals, jantar.id)).toMatchObject({ state: 'pending', displayLabel: 'Jantar (com lanche)' });
    const pendentesDaTarde = meals.filter((m) => [lanche.id, jantar.id].includes(m.schedule.id) && m.state !== 'merged');
    expect(pendentesDaTarde.map((m) => m.schedule.id)).toEqual([jantar.id]);
  });

  it('aceite H23: o jantar leva os itens das duas', async () => {
    const { lanche, jantar } = await quatroRefeicoes();
    await repo.mergeIntoNext(lanche.id, DIA, sp('15:50'));
    expect(de(await repo.day(DIA), jantar.id).items.map((i) => i.foodNameSnapshot).sort()).toEqual(['Banana', 'Sopa']);
  });

  it('o estado do lanche aponta para o jantar', async () => {
    const { lanche, jantar } = await quatroRefeicoes();
    await repo.mergeIntoNext(lanche.id, DIA, sp('15:50'));
    const [estado] = await db.mealDayStatus.toArray();
    expect(estado).toMatchObject({ scheduleId: lanche.id, localDate: DIA, state: 'merged', mergedIntoScheduleId: jantar.id });
  });

  it('aceite H23: "Já comi" no jantar grava os itens das duas e guarda que foram juntadas', async () => {
    const { lanche, jantar } = await quatroRefeicoes();
    await repo.mergeIntoNext(lanche.id, DIA, sp('15:50'));
    const record = await repo.markEaten(jantar.id, DIA, sp('20:10'));
    expect(record.mergedScheduleIds).toEqual([lanche.id]);
    const itens = await db.mealItems.where('mealRecordId').equals(record.id).toArray();
    expect(itens.map((i) => i.foodNameSnapshot).sort()).toEqual(['Banana', 'Sopa']);
  });

  it('refeição sem junção não ganha mergedScheduleIds', async () => {
    const { almoco } = await quatroRefeicoes();
    const record = await repo.markEaten(almoco.id, DIA, sp('12:40'));
    expect(record.mergedScheduleIds).toBeUndefined();
  });

  it('juntar pula a próxima que já foi comida', async () => {
    const { almoco, lanche, jantar } = await quatroRefeicoes();
    await repo.markEaten(lanche.id, DIA, sp('12:00'));
    await repo.mergeIntoNext(almoco.id, DIA, sp('12:20'));
    expect(de(await repo.day(DIA), jantar.id).displayLabel).toBe('Jantar (com almoço)');
  });

  it('a última refeição do dia não tem com quem juntar ⇒ rejeita e nada muda', async () => {
    const { jantar } = await quatroRefeicoes();
    await rejeitaPelaRegra(repo.mergeIntoNext(jantar.id, DIA, sp('19:50')));
    expect(await db.mealDayStatus.count()).toBe(0);
  });

  it('juntar não grava nenhuma refeição', async () => {
    const { lanche } = await quatroRefeicoes();
    await repo.mergeIntoNext(lanche.id, DIA, sp('15:50'));
    expect(await db.mealRecords.count()).toBe(0);
  });
});

describe('isolamento: só os planos de refeição entram no dia', () => {
  it('um plano de água no mesmo horário não vira refeição', async () => {
    const agua: RecurrencePlan = {
      id: 'rp-agua',
      moduleType: 'water',
      rule: { type: 'daily', times: ['12:30'] },
      anchorDate: '2026-12-01',
      timeZoneId: SP,
      enabled: true,
    };
    await db.recurrencePlans.add(agua);
    const { almoco } = await quatroRefeicoes();
    const meals = await repo.day(DIA);
    expect(meals).toHaveLength(4);
    expect(meals.map((m) => m.schedule.id)).toContain(almoco.id);
  });
});
