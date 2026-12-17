import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IsoUtc, TimeZoneId } from '../domain/types';
import { createDataLayer, type DataLayer } from '.';
import { RotinaDB } from './db';
import type { QueuedEvent } from './event-queue';

/**
 * Revisão 4: um evento que falha sempre não pode ficar na fila para sempre.
 * Cada falha soma 1 em `attempts` no próprio registro; na 5ª, ele é descartado.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const QUANDO: IsoUtc = '2026-12-17T14:55:00.000Z';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-consolidacao-r4-${crypto.randomUUID()}`);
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

function falharGravacaoDeAgua(): void {
  const falha = () => Dexie.Promise.reject(new Error('falha de disco simulada'));
  vi.spyOn(db.waterLogs, 'add').mockImplementation(falha);
  vi.spyOn(db.waterLogs, 'put').mockImplementation(falha);
  vi.spyOn(db.waterLogs, 'bulkAdd').mockImplementation(falha);
  vi.spyOn(db.waterLogs, 'bulkPut').mockImplementation(falha);
}

const AGUA: QueuedEvent = { id: 'ev-1', type: 'water', amountMl: 250, occurredAtUtc: QUANDO, timeZoneId: SP };
const OUTRA: QueuedEvent = { id: 'ev-2', type: 'water', amountMl: 300, occurredAtUtc: QUANDO, timeZoneId: SP };

async function consolidarIgnorandoErro(): Promise<void> {
  await data.events.consolidate(QUANDO).catch(() => undefined);
}

describe('tentativas de consolidação', () => {
  it('cada falha soma 1 em attempts no registro da fila', async () => {
    falharGravacaoDeAgua();
    await data.eventQueue.events.put(AGUA);
    await consolidarIgnorandoErro();
    expect((await data.eventQueue.events.get('ev-1'))?.attempts).toBe(1);
    await consolidarIgnorandoErro();
    expect((await data.eventQueue.events.get('ev-1'))?.attempts).toBe(2);
  });

  it('a falha ainda é relançada', async () => {
    falharGravacaoDeAgua();
    await data.eventQueue.events.put(AGUA);
    await expect(data.events.consolidate(QUANDO)).rejects.toThrow(/falha de disco/);
  });

  it('na 4ª falha o evento continua na fila; na 5ª, é descartado', async () => {
    falharGravacaoDeAgua();
    await data.eventQueue.events.put(AGUA);
    for (let i = 0; i < 4; i += 1) await consolidarIgnorandoErro();
    expect((await data.eventQueue.events.get('ev-1'))?.attempts).toBe(4);
    await consolidarIgnorandoErro();
    expect(await data.eventQueue.events.get('ev-1')).toBeUndefined();
  });

  it('descartar o evento que falha não leva os outros junto', async () => {
    await data.eventQueue.events.bulkPut([{ ...AGUA, attempts: 4 }, OUTRA]);
    const add = db.waterLogs.add.bind(db.waterLogs);
    vi.spyOn(db.waterLogs, 'add').mockImplementation((item, key) =>
      item.amountMl === 250 ? Dexie.Promise.reject(new Error('falha de disco simulada')) : add(item, key),
    );
    await consolidarIgnorandoErro();
    expect(await data.eventQueue.events.count()).toBe(0);
    expect((await db.waterLogs.toArray()).map((l) => l.amountMl)).toEqual([300]);
  });
});
