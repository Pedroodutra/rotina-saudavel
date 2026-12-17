import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventQueueDB, enqueueEvent, type QueuedEvent } from './event-queue';

/**
 * T-323 (H21/H22, D3-12): fila de eventos que o service worker grava, num
 * IndexedDB separado. Contratos inferidos:
 * - `enqueueEvent` guarda o evento como veio (id, tipo, quantidade ou refeição,
 *   instante, fuso).
 * - Gravar o mesmo id de novo não duplica nem lança (o SW pode repetir).
 * - Água com quantidade que não é inteiro > 0, ou refeição sem id, rejeita e não grava.
 */

const SP = 'America/Sao_Paulo';
let queue: EventQueueDB;

beforeEach(() => {
  queue = new EventQueueDB(`teste-fila-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await queue.delete();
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

const AGUA: QueuedEvent = { id: 'ev-1', type: 'water', amountMl: 250, occurredAtUtc: '2026-12-17T14:55:00.000Z', timeZoneId: SP };
const COMI: QueuedEvent = { id: 'ev-2', type: 'meal_eaten', scheduleId: 'almoco', occurredAtUtc: '2026-12-17T15:20:00.000Z', timeZoneId: SP };
const DEPOIS: QueuedEvent = { id: 'ev-3', type: 'meal_later', scheduleId: 'almoco', occurredAtUtc: '2026-12-17T15:21:00.000Z', timeZoneId: SP };

describe('enqueueEvent', () => {
  it('grava um evento de água como veio', async () => {
    await enqueueEvent(queue, AGUA);
    expect(await queue.events.toArray()).toEqual([AGUA]);
  });

  it('grava "Já comi" e "Mais tarde" com o id da refeição', async () => {
    await enqueueEvent(queue, COMI);
    await enqueueEvent(queue, DEPOIS);
    expect(await queue.events.orderBy('occurredAtUtc').toArray()).toEqual([COMI, DEPOIS]);
  });

  it('o mesmo id duas vezes fica um só, sem lançar', async () => {
    await enqueueEvent(queue, AGUA);
    await enqueueEvent(queue, AGUA);
    expect(await queue.events.count()).toBe(1);
  });

  it('água com 0 ml ⇒ rejeita', async () => {
    await rejeitaPelaRegra(enqueueEvent(queue, { ...AGUA, amountMl: 0 }));
  });

  it('água com quantidade quebrada (2,5 ml) ⇒ rejeita', async () => {
    await rejeitaPelaRegra(enqueueEvent(queue, { ...AGUA, amountMl: 2.5 }));
  });

  it('evento inválido não fica na fila (só o válido fica)', async () => {
    await enqueueEvent(queue, AGUA);
    await enqueueEvent(queue, { ...AGUA, id: 'ev-9', amountMl: -250 }).catch(() => undefined);
    expect(await queue.events.toArray()).toEqual([AGUA]);
  });

  it('refeição sem id ⇒ rejeita', async () => {
    await rejeitaPelaRegra(enqueueEvent(queue, { ...COMI, scheduleId: '' }));
  });
});
