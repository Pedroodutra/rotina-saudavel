import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../domain/meal-schedule';
import type { MealTemplateItem } from '../domain/nutrition';
import type { IsoUtc, LocalTime, TimeZoneId } from '../domain/types';
import { dailyWaterTotal } from '../domain/water';
import { createDataLayer, type DataLayer } from '.';
import { RotinaDB } from './db';
import type { QueuedEvent } from './event-queue';

/**
 * T-323 (H21/H22, D3-12): a página leva a fila do SW para o banco principal.
 * - Água ⇒ `waterLogs` com `source: 'notification'`, `occurrenceKey = notif:<id>`,
 *   o instante e o fuso do TOQUE (não o da consolidação).
 * - "Já comi" ⇒ `MealScheduleRepository.markEaten` no dia local do toque.
 * - "Mais tarde" ⇒ `postpone(+30 min)` contado a partir do toque.
 * - Idempotente: consolidar duas vezes não duplica; um evento já gravado (a página
 *   caiu entre gravar e tirar da fila) só sai da fila. O evento só sai da fila
 *   depois de gravado: se a gravação falha, ele continua lá.
 * - Devolve quantos eventos entraram no banco nesta chamada.
 * Contrato inferido: "Mais tarde" usa o instante do toque como "agora" do adiamento.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const DIA = '2026-12-17';

/** Hora local de São Paulo (UTC−3) num dia de dezembro de 2026 → UTC. */
function sp(hhmm: LocalTime, dia = 17): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, dia, (h ?? 0) + 3, m ?? 0)).toISOString();
}

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-consolidacao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
  await data.eventQueue.delete();
});

function agua(id: string, amountMl: number, quando: IsoUtc): QueuedEvent {
  return { id, type: 'water', amountMl, occurredAtUtc: quando, timeZoneId: SP };
}

/** Grava direto na tabela da fila (o SW usa `enqueueEvent`, que é testado à parte). */
async function naFila(...eventos: QueuedEvent[]): Promise<void> {
  await data.eventQueue.events.bulkPut(eventos);
}

async function aguaDoDia(dia = DIA): Promise<number> {
  return dailyWaterTotal(await data.water.logsOn(dia, SP), dia, SP);
}

const ARROZ: MealTemplateItem = {
  foodId: 'f-arroz',
  foodNameSnapshot: 'Arroz',
  baseQuantityMilliSnapshot: 100_000,
  baseUnitSnapshot: 'g',
  perBaseSnapshot: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 },
  defaultQuantityMilli: 150_000,
};

async function almoco(): Promise<MealSchedule> {
  return data.mealSchedule.save(
    {
      mealType: 'lunch',
      label: 'Almoço',
      plannedItems: [ARROZ],
      remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
      rule: { type: 'daily', times: ['12:30'] },
    },
    '2026-12-01T12:00:00.000Z',
  );
}

describe('consolidar água', () => {
  it('aceite H21: 1.250 ml no app + "+250 ml" pela notificação ⇒ 1.500 ml no dia', async () => {
    await data.water.addLog({ amountMl: 1_250, occurredAtUtc: sp('10:00'), timeZoneId: SP, source: 'manual' });
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    expect(await aguaDoDia()).toBe(1_500);
  });

  it('o registro vem da notificação, com a chave "notif:<id>"', async () => {
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    expect(await db.waterLogs.toArray()).toEqual([
      expect.objectContaining({ amountMl: 250, source: 'notification', occurrenceKey: 'notif:ev-1', timeZoneId: SP }),
    ]);
  });

  it('usa o instante do toque, não o da consolidação', async () => {
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('18:00'));
    expect((await db.waterLogs.toArray())[0]?.occurredAtUtc).toBe(sp('11:55'));
  });

  it('toque às 23:50 consolidado no dia seguinte conta no dia do toque', async () => {
    await naFila(agua('ev-1', 250, sp('23:50', 16)));
    await data.events.consolidate(sp('08:00', 17));
    expect(await aguaDoDia('2026-12-16')).toBe(250);
    expect(await aguaDoDia('2026-12-17')).toBe(0);
  });

  it('o evento sai da fila depois de gravado', async () => {
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    expect(await data.eventQueue.events.count()).toBe(0);
  });

  it('devolve quantos eventos entraram', async () => {
    await naFila(agua('ev-1', 250, sp('11:00')), agua('ev-2', 500, sp('11:30')), agua('ev-3', 250, sp('11:55')));
    expect(await data.events.consolidate(sp('12:00'))).toBe(3);
  });

  it('fila vazia ⇒ 0 e nada gravado', async () => {
    expect(await data.events.consolidate(sp('12:00'))).toBe(0);
    expect(await db.waterLogs.count()).toBe(0);
  });
});

describe('consolidação idempotente', () => {
  it('consolidar duas vezes não duplica a água', async () => {
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    await data.events.consolidate(sp('12:01'));
    expect(await db.waterLogs.count()).toBe(1);
  });

  it('a segunda consolidação devolve 0', async () => {
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    expect(await data.events.consolidate(sp('12:01'))).toBe(0);
  });

  it('evento já gravado (a página caiu antes de tirar da fila) não duplica', async () => {
    await data.water.addLog({ amountMl: 250, occurredAtUtc: sp('11:55'), timeZoneId: SP, source: 'notification', occurrenceKey: 'notif:ev-1' });
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00'));
    expect(await db.waterLogs.count()).toBe(1);
  });

  it('evento já gravado só sai da fila, e não conta como novo', async () => {
    await data.water.addLog({ amountMl: 250, occurredAtUtc: sp('11:55'), timeZoneId: SP, source: 'notification', occurrenceKey: 'notif:ev-1' });
    await naFila(agua('ev-1', 250, sp('11:55')));
    expect(await data.events.consolidate(sp('12:00'))).toBe(0);
    expect(await data.eventQueue.events.count()).toBe(0);
  });

  it('se a gravação falha, o evento fica na fila e entra na consolidação seguinte', async () => {
    const falha = () => Dexie.Promise.reject(new Error('falha de disco simulada'));
    vi.spyOn(db.waterLogs, 'add').mockImplementation(falha);
    vi.spyOn(db.waterLogs, 'put').mockImplementation(falha);
    vi.spyOn(db.waterLogs, 'bulkAdd').mockImplementation(falha);
    vi.spyOn(db.waterLogs, 'bulkPut').mockImplementation(falha);
    await naFila(agua('ev-1', 250, sp('11:55')));
    await data.events.consolidate(sp('12:00')).catch(() => undefined);
    vi.restoreAllMocks();
    await data.events.consolidate(sp('12:05'));
    expect(await aguaDoDia()).toBe(250);
    expect(await data.eventQueue.events.count()).toBe(0);
  });
});

describe('consolidar "Já comi" e "Mais tarde"', () => {
  it('"Já comi" grava a refeição daquele horário', async () => {
    const s = await almoco();
    await naFila({ id: 'ev-1', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:35'), timeZoneId: SP });
    await data.events.consolidate(sp('13:00'));
    expect(await db.mealRecords.toArray()).toEqual([expect.objectContaining({ mealScheduleId: s.id, localDate: DIA, mealType: 'lunch' })]);
  });

  it('"Já comi" grava os itens planejados', async () => {
    const s = await almoco();
    await naFila({ id: 'ev-1', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:35'), timeZoneId: SP });
    await data.events.consolidate(sp('13:00'));
    expect((await db.mealItems.toArray()).map((i) => i.foodNameSnapshot)).toEqual(['Arroz']);
  });

  it('"Já comi" marca a refeição como comida no dia', async () => {
    const s = await almoco();
    await naFila({ id: 'ev-1', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:35'), timeZoneId: SP });
    await data.events.consolidate(sp('13:00'));
    expect((await data.mealSchedule.day(DIA))[0]?.state).toBe('eaten');
  });

  it('"Já comi" consolidado duas vezes (ou tocado duas vezes) grava uma refeição só', async () => {
    const s = await almoco();
    await naFila(
      { id: 'ev-1', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:35'), timeZoneId: SP },
      { id: 'ev-2', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:36'), timeZoneId: SP },
    );
    await data.events.consolidate(sp('13:00'));
    await data.events.consolidate(sp('13:01'));
    expect(await db.mealRecords.count()).toBe(1);
  });

  it('"Mais tarde" adia 30 min a partir do toque (toque 12:20, almoço 12:30 ⇒ 13:00)', async () => {
    const s = await almoco();
    await naFila({ id: 'ev-1', type: 'meal_later', scheduleId: s.id, occurredAtUtc: sp('12:20'), timeZoneId: SP });
    await data.events.consolidate(sp('14:00'));
    expect((await data.mealSchedule.day(DIA))[0]).toMatchObject({ state: 'postponed', dueAtUtc: sp('13:00') });
  });

  it('"Mais tarde" consolidado duas vezes adia uma vez só', async () => {
    const s = await almoco();
    await naFila({ id: 'ev-1', type: 'meal_later', scheduleId: s.id, occurredAtUtc: sp('12:20'), timeZoneId: SP });
    await data.events.consolidate(sp('12:25'));
    await data.events.consolidate(sp('12:26'));
    expect((await data.mealSchedule.day(DIA))[0]?.dueAtUtc).toBe(sp('13:00'));
  });

  it('refeição e água na mesma fila: tudo entra e a fila esvazia', async () => {
    const s = await almoco();
    await naFila(agua('ev-1', 250, sp('11:55')), { id: 'ev-2', type: 'meal_eaten', scheduleId: s.id, occurredAtUtc: sp('12:35'), timeZoneId: SP });
    expect(await data.events.consolidate(sp('13:00'))).toBe(2);
    expect(await data.eventQueue.events.count()).toBe(0);
  });
});
