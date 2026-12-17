import { buildDayNotification, DAY_NOTIFICATION_TAG, type DayNotificationState } from '../domain/day-notification';

/**
 * Lado da página da notificação do dia (H21/H22). Nada de rede: é uma
 * notificação local via `ServiceWorkerRegistration.showNotification`.
 * O service worker (`src/pwa/sw-handlers.ts`) trata `notificationclick`:
 * botão ⇒ grava na fila (`src/data/event-queue.ts`) e mostra a notificação de
 * novo com o total recalculado; toque no texto ⇒ abre/foca o app em Água.
 */

/** Mensagens SW → página. */
export type SwToPageMessage = { type: 'rotina:events-queued' } | { type: 'rotina:open'; target: OpenTarget };

/** Parâmetro de URL com que o SW abre o app no lugar certo (sem dado pessoal). */
export const OPEN_TARGET_PARAM = 'abrir';
export type OpenTarget = 'agua';

export type NotificationSupport = 'supported' | 'no_actions' | 'unsupported';

const EVENTS_QUEUED_TYPE: SwToPageMessage['type'] = 'rotina:events-queued';
const OPEN_TYPE: SwToPageMessage['type'] = 'rotina:open';
const OPEN_TARGETS: readonly OpenTarget[] = ['agua'];

function isOpenTarget(value: unknown): value is OpenTarget {
  return OPEN_TARGETS.includes(value as OpenTarget);
}

function hasNotificationApi(): boolean {
  return typeof Notification !== 'undefined';
}

function hasServiceWorker(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker !== undefined;
}

/** Registro pronto do SW, ou `undefined` sem suporte (nunca lança). */
async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!hasServiceWorker()) return undefined;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return undefined;
  }
}

/** Android/Chrome com `actions`; iPhone sem botões; navegador sem notificação. */
export function notificationSupport(): NotificationSupport {
  if (!hasNotificationApi() || !hasServiceWorker()) return 'unsupported';
  const maxActions = (Notification as unknown as { maxActions?: number }).maxActions;
  return typeof maxActions === 'number' && maxActions >= 2 ? 'supported' : 'no_actions';
}

/** Pede a permissão (só a partir de um toque da pessoa). */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (notificationSupport() === 'unsupported') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

/** Mostra ou substitui (mesma `tag`) a notificação do dia. Sem permissão ⇒ não faz nada. */
export async function showDayNotification(state: DayNotificationState, nowUtc: string): Promise<void> {
  if (!hasNotificationApi() || Notification.permission !== 'granted') return;
  const reg = await registration();
  if (!reg) return;
  const { title, ...options } = buildDayNotification(state, nowUtc);
  await reg.showNotification(title, options);
}

export async function closeDayNotification(): Promise<void> {
  const reg = await registration();
  if (!reg) return;
  for (const n of await reg.getNotifications({ tag: DAY_NOTIFICATION_TAG })) {
    if (n.tag === DAY_NOTIFICATION_TAG) n.close();
  }
}

/**
 * Ouve o SW: `onEventsQueued` (a casca consolida a fila e atualiza a tela) e, se
 * passado, `onOpen(target)` quando a pessoa toca no texto da notificação com o app
 * aberto (a casca leva para o lugar certo, T-329).
 */
export function listenToServiceWorker(onEventsQueued: () => void, onOpen?: (target: OpenTarget) => void): () => void {
  if (!hasServiceWorker()) return () => undefined;
  const sw = navigator.serviceWorker;
  const listener = (event: MessageEvent): void => {
    const message: unknown = event.data;
    if (typeof message !== 'object' || message === null) return;
    const { type, target } = message as { type?: unknown; target?: unknown };
    if (type === EVENTS_QUEUED_TYPE) onEventsQueued();
    else if (type === OPEN_TYPE && isOpenTarget(target)) onOpen?.(target);
  };
  sw.addEventListener('message', listener);
  return () => sw.removeEventListener('message', listener);
}
