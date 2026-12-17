import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventQueueDB } from '../data/event-queue';
import {
  buildDayNotification,
  DAY_NOTIFICATION_TAG,
  PRIVATE_NOTIFICATION_TITLE,
  type DayNotificationState,
} from '../domain/day-notification';
import { handleNotificationClick, type SwScope } from './sw-handlers';

/**
 * Revisão final do corte 3: com "esconder detalhes", o SW age a partir do
 * `notification.data` reduzido (sem total, meta, "Faltam" nem rótulos) e a
 * notificação nova continua sem esses detalhes.
 */

const SP = 'America/Sao_Paulo';
/** 11:55 em SP: almoço das 12:30 fora da janela de 15 min. */
const AGORA = '2026-12-17T14:55:00.000Z';

const ESTADO: DayNotificationState = {
  version: 1,
  localDate: '2026-12-17',
  timeZoneId: SP,
  waterTotalMl: 1250,
  waterGoalMl: 2000,
  amountsMl: [250, 500],
  meals: [
    {
      scheduleId: 'almoco',
      label: 'Almoço',
      time: '12:30',
      dueAtUtc: '2026-12-17T15:30:00.000Z',
    },
  ],
  pendingLine: 'Faltam: 750 ml de água',
  hideDetails: true,
  updatedAtUtc: '2026-12-17T14:00:00.000Z',
};

function semDetalhes(data: unknown): void {
  const json = JSON.stringify(data);
  expect(data).not.toHaveProperty('waterTotalMl');
  expect(data).not.toHaveProperty('waterGoalMl');
  expect(data).not.toHaveProperty('pendingLine');
  expect(json).not.toContain('Almoço');
  expect(json).not.toContain('12:30');
  expect(json).not.toContain('1250');
  expect(json).not.toContain('Faltam');
}

describe('SW com o `data` reduzido', () => {
  const fila = new EventQueueDB();
  afterEach(async () => {
    await fila.events.clear();
  });

  it('botão de água grava na fila e mostra de novo sem detalhes', async () => {
    const showNotification = vi.fn(() => Promise.resolve());
    const postMessage = vi.fn();
    const scope = {
      registration: { showNotification },
      clients: {
        matchAll: vi.fn(() => Promise.resolve([{ type: 'window', postMessage }])),
        openWindow: vi.fn(),
      },
      location: { origin: 'https://rotina.example' },
    } as unknown as SwScope;
    const promessas: Promise<unknown>[] = [];
    const data = buildDayNotification(ESTADO, AGORA).data;
    handleNotificationClick(scope, {
      action: 'water:250',
      notification: { tag: DAY_NOTIFICATION_TAG, data },
      waitUntil: (p: Promise<unknown>) => promessas.push(p),
    } as unknown as NotificationEvent);
    await Promise.all(promessas);

    expect(await fila.events.toArray()).toEqual([
      expect.objectContaining({ type: 'water', amountMl: 250, timeZoneId: SP }),
    ]);
    const [titulo, opcoes] = showNotification.mock.calls.at(-1) as unknown as [string, { data: unknown }];
    expect(titulo).toBe(PRIVATE_NOTIFICATION_TITLE);
    semDetalhes(opcoes.data);
    expect(postMessage).toHaveBeenCalledWith({ type: 'rotina:events-queued' });
  });
});
