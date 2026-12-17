import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ALL_DATA_TABLES,
  RotinaDB,
  type FoodPrefRecord,
  type MealDayStatusRecord,
  type MealScheduleRecord,
  type TrainingCarryoverRecord,
} from './db';
import { FieldCipher } from './field-cipher';
import { DeleteService } from './delete-service';
import { EventQueueDB, type QueuedEvent } from './event-queue';
import { createDataLayer } from './index';
import type { RecurrencePlan } from '../domain/types';

/**
 * T-302 (D3-10): exclusão com as tabelas do corte 3.
 *  - `nutrition` também apaga foodPrefs, mealSchedules, mealDayStatus e as recorrências `meal`;
 *  - `training` também apaga trainingCarryovers;
 *  - "apagar tudo" limpa ALL_DATA_TABLES (inclusive as do corte 3), a chave e a fila de eventos do SW.
 */

const SP = 'America/Sao_Paulo';
const AGORA = '2026-12-16T12:00:00.000Z';
const CUT3_NUTRICAO = ['foodPrefs', 'mealSchedules', 'mealDayStatus'] as const;

let db: RotinaDB;
let service: DeleteService;

const RECORRENCIAS: RecurrencePlan[] = [
  { id: 'rp-agua', moduleType: 'water', rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  { id: 'rp-med', moduleType: 'medication', rule: { type: 'daily', times: ['08:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  { id: 'rp-treino', moduleType: 'training', rule: { type: 'weekly_days', days: [1, 3, 5], times: ['18:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  { id: 'rp-almoco', moduleType: 'meal', rule: { type: 'daily', times: ['12:30'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  { id: 'rp-jantar', moduleType: 'meal', rule: { type: 'daily', times: ['19:30'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
];

const PREF: FoodPrefRecord = { foodRef: 'taco:488', lastUsedAtUtc: AGORA, useCount: 2, measureGramsOverride: { unidade: 60 } };
const HORARIO: MealScheduleRecord = { id: 'ms1', recurrencePlanId: 'rp-almoco', mealType: 'lunch', label: 'Almoço', plannedItems: [], remindersMinutesBefore: [15, 5, 0], createdAtUtc: AGORA, updatedAtUtc: AGORA };
const ESTADO: MealDayStatusRecord = { id: 'st1', scheduleId: 'ms1', localDate: '2026-12-16', state: 'eaten', mealRecordId: 'mr1', updatedAtUtc: AGORA };
const EXTRA: TrainingCarryoverRecord = {
  id: 'tc1',
  planId: 'tp1',
  cycleStartAdvance: 0,
  fromSessionId: 'ws1',
  fromDayId: 'A',
  toDayId: 'C',
  exerciseId: 'ex1',
  planned: { exerciseId: 'ex1', plannedSets: 3 },
  status: 'pending',
  createdAtUtc: AGORA,
};

async function semear(alvo: RotinaDB): Promise<void> {
  await alvo.profile.put({ id: 'singleton', adultConfirmedAt: '2026-12-01T10:00:00.000Z', adultNoticeVersion: 'v1', timeZoneId: SP, showReminderDetails: false });
  await alvo.recurrencePlans.bulkPut(RECORRENCIAS);
  await alvo.waterLogs.put({ id: 'w1', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: SP, source: 'manual' });
  await alvo.mealRecords.put({ id: 'mr1', mealType: 'lunch', occurredAtUtc: AGORA, localDate: '2026-12-16', timeZoneId: SP, createdAtUtc: AGORA, mealScheduleId: 'ms1' });
  await alvo.workoutSessions.put({ id: 'ws1', planId: 'tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'tp1#0', status: 'completed', startedAtUtc: AGORA, endedAtUtc: AGORA });
  await alvo.table('foodPrefs').put(PREF);
  await alvo.table('mealSchedules').put(HORARIO);
  await alvo.table('mealDayStatus').put(ESTADO);
  await alvo.table('trainingCarryovers').put(EXTRA);
}

beforeEach(async () => {
  db = new RotinaDB(`teste-exclusao-c3-${crypto.randomUUID()}`);
  const cipher = new FieldCipher(db);
  await cipher.init();
  service = new DeleteService(db);
  await semear(db);
});

afterEach(async () => {
  await db.delete();
});

async function idsRecorrencia(): Promise<string[]> {
  return (await db.recurrencePlans.toCollection().primaryKeys()).map(String).sort();
}

describe('DeleteService.deleteModule("nutrition") no corte 3', () => {
  it('apaga as preferências de alimento, os horários de refeição e os estados do dia', async () => {
    await service.deleteModule('nutrition');
    for (const t of CUT3_NUTRICAO) expect(await db.table(t).count(), t).toBe(0);
  });

  it('apaga as recorrências meal e mantém as de água, remédio e treino', async () => {
    await service.deleteModule('nutrition');
    expect(await idsRecorrencia()).toEqual(['rp-agua', 'rp-med', 'rp-treino']);
  });

  it('continua apagando as refeições do corte 2', async () => {
    await service.deleteModule('nutrition');
    expect(await db.mealRecords.count()).toBe(0);
  });

  it('não mexe nos extras do treino nem na água', async () => {
    await service.deleteModule('nutrition');
    expect(await db.table('trainingCarryovers').toArray()).toEqual([EXTRA]);
    expect(await db.waterLogs.count()).toBe(1);
  });
});

describe('DeleteService.deleteModule("training") no corte 3', () => {
  it('apaga os extras do ciclo (trainingCarryovers)', async () => {
    await service.deleteModule('training');
    expect(await db.table('trainingCarryovers').count()).toBe(0);
  });

  it('não mexe nos horários de refeição nem nas recorrências meal', async () => {
    await service.deleteModule('training');
    for (const t of CUT3_NUTRICAO) expect(await db.table(t).count(), t).toBe(1);
    expect(await idsRecorrencia()).toEqual(['rp-agua', 'rp-almoco', 'rp-jantar', 'rp-med']);
  });
});

describe('DeleteService.deleteModule: outros módulos não tocam no corte 3', () => {
  it('apagar a água mantém as 4 tabelas do corte 3 e as recorrências meal', async () => {
    await service.deleteModule('water');
    expect(await db.table('foodPrefs').toArray()).toEqual([PREF]);
    expect(await db.table('mealSchedules').toArray()).toEqual([HORARIO]);
    expect(await db.table('mealDayStatus').toArray()).toEqual([ESTADO]);
    expect(await db.table('trainingCarryovers').toArray()).toEqual([EXTRA]);
    expect(await idsRecorrencia()).toEqual(['rp-almoco', 'rp-jantar', 'rp-med', 'rp-treino']);
  });
});

describe('DeleteService.deleteEverything no corte 3', () => {
  it('esvazia todas as tabelas de ALL_DATA_TABLES, inclusive as do corte 3', async () => {
    await service.deleteEverything();
    for (const t of ALL_DATA_TABLES) expect(await db.table(t).count(), t).toBe(0);
  });

  it('apaga a chave local', async () => {
    await service.deleteEverything();
    expect(await db.keys.count()).toBe(0);
  });
});

describe('"Apagar tudo" pela DataLayer: a fila de eventos do service worker', () => {
  let fila: EventQueueDB;
  const filas: EventQueueDB[] = [];

  beforeEach(() => {
    fila = new EventQueueDB(`${db.name}-eventos`);
    filas.push(fila);
  });

  afterEach(async () => {
    while (filas.length > 0) await filas.pop()?.delete();
  });

  const EVENTO: QueuedEvent = { id: 'e1', type: 'water', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: SP };

  it('apagar tudo também esvazia a fila de eventos', async () => {
    await fila.events.put(EVENTO);
    const layer = createDataLayer(db, fila);

    await layer.deletion.deleteEverything();

    expect(await fila.events.count()).toBe(0);
  });

  it('apagar tudo pela DataLayer esvazia também as tabelas do corte 3', async () => {
    await fila.events.put(EVENTO);
    const layer = createDataLayer(db, fila);

    await layer.deletion.deleteEverything();

    for (const t of ALL_DATA_TABLES) expect(await db.table(t).count(), t).toBe(0);
  });

  it('apagar só a Alimentação não mexe na fila de eventos', async () => {
    await fila.events.put(EVENTO);
    const layer = createDataLayer(db, fila);

    await layer.deletion.deleteModule('nutrition');

    expect(await fila.events.toArray()).toEqual([EVENTO]);
  });
});
