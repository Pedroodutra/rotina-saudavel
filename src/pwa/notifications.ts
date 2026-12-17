import type { DayNotificationState } from '../domain/day-notification';

/**
 * Lado da página da notificação do dia (H21/H22). Nada de rede: é uma
 * notificação local via `ServiceWorkerRegistration.showNotification`.
 * O service worker (`src/pwa/sw.ts`, T-322) trata `notificationclick`:
 * botão ⇒ grava na fila (`src/data/event-queue.ts`) e mostra a notificação de
 * novo com o total recalculado; toque no texto ⇒ abre/foca o app em Água.
 */

/** Mensagens SW → página. */
export type SwToPageMessage = { type: 'rotina:events-queued' };

/** Parâmetro de URL com que o SW abre o app no lugar certo (sem dado pessoal). */
export const OPEN_TARGET_PARAM = 'abrir';
export type OpenTarget = 'agua';

export type NotificationSupport = 'supported' | 'no_actions' | 'unsupported';

/** Android/Chrome com `actions`; iPhone sem botões; navegador sem notificação. */
export function notificationSupport(): NotificationSupport {
  // SCAFFOLD: substituir em T-324
  throw new Error('não implementado');
}

/** Pede a permissão (só a partir de um toque da pessoa). */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  // SCAFFOLD: substituir em T-324
  throw new Error('não implementado');
}

/** Mostra ou substitui (mesma `tag`) a notificação do dia. Sem permissão ⇒ não faz nada. */
export async function showDayNotification(_state: DayNotificationState, _nowUtc: string): Promise<void> {
  // SCAFFOLD: substituir em T-324
  throw new Error('não implementado');
}

export async function closeDayNotification(): Promise<void> {
  // SCAFFOLD: substituir em T-324
  throw new Error('não implementado');
}

/** Ouve o SW e chama `onEventsQueued` (a casca consolida a fila e atualiza a tela). */
export function listenToServiceWorker(_onEventsQueued: () => void): () => void {
  // SCAFFOLD: substituir em T-324
  throw new Error('não implementado');
}
