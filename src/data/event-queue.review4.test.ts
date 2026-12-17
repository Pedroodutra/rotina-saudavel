import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventQueueDB, enqueueEvent, type QueuedEvent } from './event-queue';

/** Revisão 4: `enqueueEvent` rejeita fuso que não é IANA (senão a consolidação lança para sempre). */

let queue: EventQueueDB;

beforeEach(() => {
  queue = new EventQueueDB(`teste-fila-r4-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await queue.delete();
});

const BASE = { id: 'ev-1', occurredAtUtc: '2026-12-17T14:55:00.000Z' } as const;

describe('enqueueEvent: fuso', () => {
  it.each(['Marte/Olympus', '', 'GMT+99'])('fuso "%s" ⇒ rejeita e não grava', async (timeZoneId) => {
    const evento: QueuedEvent = { ...BASE, type: 'water', amountMl: 250, timeZoneId };
    await expect(enqueueEvent(queue, evento)).rejects.toThrow(/fuso/i);
    expect(await queue.events.count()).toBe(0);
  });

  it('fuso válido continua aceito', async () => {
    await enqueueEvent(queue, { ...BASE, type: 'meal_eaten', scheduleId: 'almoco', timeZoneId: 'America/Sao_Paulo' });
    expect(await queue.events.count()).toBe(1);
  });
});
