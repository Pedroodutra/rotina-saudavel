import type { DataLayer } from '../data';
import { utcToLocalDate } from '../domain/time';
import { listenToServiceWorker, showDayNotification } from './notifications';

/**
 * Ponte página ↔ SW (H21/H22, D3-12). A página consolida a fila de eventos do SW
 * no banco principal e regrava a notificação do dia a partir do banco, que é a
 * fonte da verdade. Roda ao abrir, ao voltar ao primeiro plano e quando o SW avisa.
 */

function canShow(): boolean {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

/** Consolida a fila e, se a notificação do dia está ligada, mostra de novo. Nunca lança. */
export async function syncDayNotification(data: DataLayer, nowUtc: string): Promise<void> {
  try {
    await data.events.consolidate(nowUtc);
  } catch {
    // Os eventos ficam na fila para a próxima vez; a notificação ainda é atualizada.
  }
  try {
    const profile = await data.profile.get();
    if (profile?.dayNotification?.enabled !== true || !canShow()) return;
    const today = utcToLocalDate(nowUtc, profile.timeZoneId);
    await showDayNotification(await data.daySummary.notificationState(today, nowUtc), nowUtc);
  } catch {
    // Notificação é um extra: uma falha aqui não pode derrubar a casca.
  }
}

/** Sincroniza agora, a cada volta ao primeiro plano e a cada aviso do SW. Devolve a função que para. */
export function startDayNotificationSync(data: DataLayer): () => void {
  let stopped = false;
  const sync = (): void => {
    if (!stopped) void syncDayNotification(data, new Date().toISOString());
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') sync();
  };
  const hasDocument = typeof document !== 'undefined';
  if (hasDocument) document.addEventListener('visibilitychange', onVisibility);
  const stopListening = listenToServiceWorker(sync);
  sync();
  return () => {
    stopped = true;
    if (hasDocument) document.removeEventListener('visibilitychange', onVisibility);
    stopListening();
  };
}
