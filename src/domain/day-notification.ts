import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from './types';

/**
 * Notificação que acompanha o dia (H21/H22). Função pura usada pela página E
 * pelo service worker: a página monta o estado; o SW recalcula o texto quando um
 * botão é tocado (sem abrir o app). Sem som, sem vibração, sem repetir.
 */

export const DAY_NOTIFICATION_TAG = 'rotina-dia';
/** Android: no máximo 2 botões. */
export const DEFAULT_NOTIFICATION_AMOUNTS_ML: readonly [number, number] = [250, 500];
/** Título quando "esconder detalhes na tela bloqueada" está ligado (padrão). */
export const PRIVATE_NOTIFICATION_TITLE = 'Rotina';

export type NotificationAction =
  | { type: 'water'; amountMl: number }
  | { type: 'meal_eaten'; scheduleId: string }
  | { type: 'meal_later'; scheduleId: string };

/** Refeição do dia como o SW precisa (sem itens: só horário e rótulo). */
export interface NotificationMeal {
  scheduleId: string;
  label: string;
  time: LocalTime;
  dueAtUtc: IsoUtc;
}

/** Vai em `notification.data`; é tudo o que o SW sabe. Nada cifrado aqui. */
export interface DayNotificationState {
  version: 1;
  localDate: LocalDate;
  timeZoneId: TimeZoneId;
  waterTotalMl: number;
  waterGoalMl?: number;
  amountsMl: readonly [number, number];
  /** Refeições pendentes do dia (já com adiamentos aplicados). */
  meals: NotificationMeal[];
  /** Linha "Faltam: …" de H23, calculada pela página. */
  pendingLine?: string;
  hideDetails: boolean;
  updatedAtUtc: IsoUtc;
}

export interface DayNotificationContent {
  title: string;
  body: string;
  actions: Array<{ action: string; title: string }>;
  tag: string;
  silent: true;
  data: DayNotificationState;
}

/**
 * Água fora das janelas de refeição; refeição a até 15 min ⇒ "Almoço às 12:30"
 * com "Já comi" / "Mais tarde". Sempre com "atualizado às HH:MM".
 */
export function buildDayNotification(_state: DayNotificationState, _nowUtc: IsoUtc): DayNotificationContent {
  // SCAFFOLD: substituir em T-323
  throw new Error('não implementado');
}

/** Codifica/decodifica o `action` dos botões ("water:250", "meal_eaten:<id>"). */
export function encodeAction(_action: NotificationAction): string {
  // SCAFFOLD: substituir em T-323
  throw new Error('não implementado');
}

export function decodeAction(_raw: string): NotificationAction | undefined {
  // SCAFFOLD: substituir em T-323
  throw new Error('não implementado');
}

/**
 * Aplica um toque no SW: soma a água (virada do dia ⇒ o total recomeça no dia
 * novo e o primeiro toque já conta nele), tira a refeição comida/adiada da lista.
 */
export function applyNotificationAction(
  _state: DayNotificationState,
  _action: NotificationAction,
  _nowUtc: IsoUtc,
): DayNotificationState {
  // SCAFFOLD: substituir em T-323
  throw new Error('não implementado');
}
