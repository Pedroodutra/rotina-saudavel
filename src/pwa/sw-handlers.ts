/// <reference lib="webworker" />
import { EventQueueDB, enqueueEvent, type QueuedEvent } from '../data/event-queue';
import {
  applyNotificationAction,
  buildDayNotification,
  DAY_NOTIFICATION_TAG,
  decodeAction,
  type DayNotificationState,
  type NotificationAction,
} from '../domain/day-notification';
import { OPEN_TARGET_PARAM, type OpenTarget, type SwToPageMessage } from './notifications';

/**
 * `notificationclick` da notificação do dia (H21/H22, D3-12). O SW nunca abre o
 * banco principal: um botão grava o evento na fila (IndexedDB separado), mostra a
 * notificação de novo com o total recalculado a partir de `notification.data` e
 * avisa as abas abertas, que consolidam a fila. Tocar no texto foca ou abre o app
 * em Água (com uma aba aberta, manda `rotina:open` e foca). Botão desconhecido ou
 * `data` inválido na nossa notificação ⇒ abre em Água também. Nada de rede.
 */

export interface SwScope {
  registration: Pick<ServiceWorkerRegistration, 'showNotification'>;
  clients: Pick<Clients, 'matchAll' | 'openWindow'>;
  location: { origin: string };
}

const EVENTS_QUEUED: SwToPageMessage = { type: 'rotina:events-queued' };
const OPEN_WATER: OpenTarget = 'agua';
const OPEN_WATER_MESSAGE: SwToPageMessage = { type: 'rotina:open', target: OPEN_WATER };

let queue: EventQueueDB | undefined;

/** Abre a fila só no primeiro toque (o SW não abre IndexedDB ao ser carregado). */
function eventQueue(): EventQueueDB {
  queue ??= new EventQueueDB();
  return queue;
}

function isDayState(data: unknown): data is DayNotificationState {
  if (typeof data !== 'object' || data === null) return false;
  const s = data as Partial<DayNotificationState>;
  return s.version === 1 && typeof s.timeZoneId === 'string' && typeof s.localDate === 'string' && Array.isArray(s.meals);
}

function toQueuedEvent(action: NotificationAction, nowUtc: string, timeZoneId: string): QueuedEvent {
  const base = { id: crypto.randomUUID(), occurredAtUtc: nowUtc, timeZoneId };
  return action.type === 'water'
    ? { ...base, type: 'water', amountMl: action.amountMl }
    : { ...base, type: action.type, scheduleId: action.scheduleId };
}

async function windowClients(scope: SwScope): Promise<readonly WindowClient[]> {
  const all = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.filter((c): c is WindowClient => c.type === 'window');
}

async function handleAction(scope: SwScope, state: DayNotificationState, action: NotificationAction): Promise<void> {
  const nowUtc = new Date().toISOString();
  // A fila primeiro: se mostrar a notificação falhar, o toque não se perde.
  await enqueueEvent(eventQueue(), toQueuedEvent(action, nowUtc, state.timeZoneId));
  try {
    const { title, ...options } = buildDayNotification(applyNotificationAction(state, action, nowUtc), nowUtc);
    await scope.registration.showNotification(title, options);
  } finally {
    // O evento já está na fila: as abas consolidam mesmo se a notificação não mudar.
    for (const client of await windowClients(scope)) client.postMessage(EVENTS_QUEUED);
  }
}

async function openWater(scope: SwScope): Promise<void> {
  const [open] = await windowClients(scope);
  if (open) {
    // A aba vai para Água sozinha (a casca roteia, T-329); sem `navigate()`.
    open.postMessage(OPEN_WATER_MESSAGE);
    await open.focus();
    return;
  }
  const url = new URL(import.meta.env.BASE_URL, scope.location.origin);
  url.searchParams.set(OPEN_TARGET_PARAM, OPEN_WATER);
  await scope.clients.openWindow(url.href);
}

export function handleNotificationClick(scope: SwScope, event: NotificationEvent): void {
  const { notification } = event;
  if (notification.tag !== DAY_NOTIFICATION_TAG) return;
  if (event.action === '') {
    event.waitUntil(openWater(scope));
    return;
  }
  const action = decodeAction(event.action);
  const state: unknown = notification.data;
  if (action === undefined || !isDayState(state)) {
    // Botão que não reconhecemos ou estado corrompido: ao menos abre o app em Água.
    event.waitUntil(openWater(scope));
    return;
  }
  event.waitUntil(handleAction(scope, state, action));
}
