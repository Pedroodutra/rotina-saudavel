import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../data';
import { RotinaDB } from '../data/db';
import { enqueueEvent } from '../data/event-queue';
import { DAY_NOTIFICATION_TAG } from '../domain/day-notification';

/**
 * T-324 (H21/H22, D3-12): a página consolida a fila do SW e atualiza a notificação.
 * Módulo novo `src/pwa/notification-sync.ts` (o caminho fica numa variável: o arquivo
 * nasce no T-324 e o typecheck não pode depender dele antes, como no sw.test.ts).
 * Contrato assumido:
 * - `syncDayNotification(data, agora)`: `data.events.consolidate(agora)`; depois, se a
 *   notificação do dia está ligada (`profile.dayNotification.enabled`) e há permissão,
 *   mostra de novo a partir do banco (`daySummary.notificationState(hoje, agora)` +
 *   `showDayNotification`). Desligada ⇒ só consolida. Falha na consolidação não impede
 *   de atualizar a notificação, e `syncDayNotification` não lança.
 * - `startDayNotificationSync(data)`: sincroniza ao abrir, ao voltar ao primeiro plano
 *   (`visibilitychange` com `visible`) e quando o SW avisa (`rotina:events-queued`).
 *   Devolve a função que para tudo. A casca (T-329) só chama isso.
 * Fakes: `Notification`, `navigator.serviceWorker` (EventTarget + `ready`) e `document`
 * (EventTarget com `visibilityState`).
 */

interface NotificationSyncModule {
  syncDayNotification(data: DataLayer, nowUtc: string): Promise<void>;
  startDayNotificationSync(data: DataLayer): () => void;
}

const SYNC_MODULE = './notification-sync';
const SP = 'America/Sao_Paulo';
/** 17/12/2026 11:55 em São Paulo. */
const AGORA = '2026-12-17T14:55:00.000Z';
const HOJE_9H = '2026-12-17T12:00:00.000Z';

let db: RotinaDB;
let data: DataLayer;
let showNotification: ReturnType<typeof vi.fn>;
let swFalso: EventTarget & { ready: Promise<unknown> };
let documentoFalso: EventTarget & { visibilityState: DocumentVisibilityState };
let parar: (() => void) | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-sync-notificacao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', {
    timeZoneId: SP,
    dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: false },
  });
  showNotification = vi.fn(() => Promise.resolve());
  swFalso = Object.assign(new EventTarget(), {
    ready: Promise.resolve({ showNotification, getNotifications: vi.fn(() => Promise.resolve([])) }),
  });
  documentoFalso = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  vi.stubGlobal('Notification', { permission: 'granted', maxActions: 2, requestPermission: vi.fn() });
  vi.stubGlobal('navigator', { serviceWorker: swFalso });
  vi.stubGlobal('document', documentoFalso);
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('sem rede'))));
  parar = undefined;
});

afterEach(async () => {
  parar?.();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

async function modulo(): Promise<NotificationSyncModule> {
  return (await import(/* @vite-ignore */ SYNC_MODULE)) as NotificationSyncModule;
}

async function aguaNaFila(id: string, amountMl: number): Promise<void> {
  await enqueueEvent(data.eventQueue, { id, type: 'water', amountMl, occurredAtUtc: AGORA, timeZoneId: SP });
}

async function aguaNoBanco(): Promise<number> {
  return (await db.waterLogs.toArray()).reduce((t, l) => t + l.amountMl, 0);
}

function ultimoEstado(): Record<string, unknown> | undefined {
  const opcoes = showNotification.mock.calls.at(-1)?.[1] as { data?: Record<string, unknown> } | undefined;
  return opcoes?.data;
}

describe('syncDayNotification', () => {
  it('consolida a água da fila no banco (source "notification") e esvazia a fila', async () => {
    await aguaNaFila('ev-1', 250);
    await (await modulo()).syncDayNotification(data, AGORA);
    expect(await db.waterLogs.toArray()).toEqual([expect.objectContaining({ amountMl: 250, source: 'notification' })]);
    expect(await data.eventQueue.events.count()).toBe(0);
  });

  it('depois de consolidar, mostra a notificação com o total do banco (1.250 + 250 = 1.500)', async () => {
    await data.water.addLog({ amountMl: 1250, occurredAtUtc: HOJE_9H, timeZoneId: SP, source: 'manual' });
    await aguaNaFila('ev-1', 250);
    await (await modulo()).syncDayNotification(data, AGORA);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification.mock.calls[0]?.[1]).toMatchObject({ tag: DAY_NOTIFICATION_TAG, silent: true });
    expect(ultimoEstado()).toMatchObject({ localDate: '2026-12-17', waterTotalMl: 1500 });
  });

  it('com a notificação desligada, só consolida (não mostra)', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: false, amountsMl: [250, 500], hideDetails: true } });
    await aguaNaFila('ev-1', 250);
    await (await modulo()).syncDayNotification(data, AGORA);
    expect(await aguaNoBanco()).toBe(250);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('sem permissão, consolida e não mostra', async () => {
    vi.stubGlobal('Notification', { permission: 'denied', maxActions: 2, requestPermission: vi.fn() });
    await aguaNaFila('ev-1', 250);
    await (await modulo()).syncDayNotification(data, AGORA);
    expect(await aguaNoBanco()).toBe(250);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('falha na consolidação não impede de atualizar a notificação, e não lança', async () => {
    const m = await modulo();
    vi.spyOn(data.events, 'consolidate').mockRejectedValue(new Error('fila corrompida'));
    await expect(m.syncDayNotification(data, AGORA)).resolves.toBeUndefined();
    expect(showNotification).toHaveBeenCalledTimes(1);
  });

  it('duas sincronizações seguidas não duplicam a água', async () => {
    await aguaNaFila('ev-1', 250);
    const m = await modulo();
    await m.syncDayNotification(data, AGORA);
    await m.syncDayNotification(data, AGORA);
    expect(await aguaNoBanco()).toBe(250);
  });
});

describe('startDayNotificationSync', () => {
  it('ao abrir, consolida a fila e atualiza a notificação', async () => {
    await aguaNaFila('ev-1', 250);
    parar = (await modulo()).startDayNotificationSync(data);
    await vi.waitFor(async () => expect(await aguaNoBanco()).toBe(250));
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalled());
  });

  it('ao voltar ao primeiro plano, consolida o que chegou enquanto estava fora', async () => {
    parar = (await modulo()).startDayNotificationSync(data);
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    await aguaNaFila('ev-2', 500);
    documentoFalso.visibilityState = 'visible';
    documentoFalso.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(async () => expect(await aguaNoBanco()).toBe(500));
    await vi.waitFor(() => expect(ultimoEstado()).toMatchObject({ waterTotalMl: 500 }));
  });

  it('ao ir para o fundo (hidden), não sincroniza', async () => {
    parar = (await modulo()).startDayNotificationSync(data);
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    await aguaNaFila('ev-2', 500);
    documentoFalso.visibilityState = 'hidden';
    documentoFalso.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 100));
    expect(await aguaNoBanco()).toBe(0);
  });

  it('quando o SW avisa "rotina:events-queued", consolida', async () => {
    parar = (await modulo()).startDayNotificationSync(data);
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    await aguaNaFila('ev-3', 250);
    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:events-queued' } }));
    await vi.waitFor(async () => expect(await aguaNoBanco()).toBe(250));
  });

  it('depois de parar, voltar ao primeiro plano não sincroniza', async () => {
    const p = (await modulo()).startDayNotificationSync(data);
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    p();
    await aguaNaFila('ev-4', 250);
    documentoFalso.dispatchEvent(new Event('visibilitychange'));
    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:events-queued' } }));
    await new Promise((r) => setTimeout(r, 100));
    expect(await aguaNoBanco()).toBe(0);
  });
});
