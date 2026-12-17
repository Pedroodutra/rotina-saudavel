import { formatInTimeZone } from 'date-fns-tz';
import { utcToLocalDate } from './time';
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

const MEAL_WINDOW_MS = 15 * 60_000;
const INT_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

function ml(value: number): string {
  return `${INT_FMT.format(value)} ml`;
}

function hhmm(utc: IsoUtc, timeZoneId: TimeZoneId): string {
  return formatInTimeZone(new Date(utc), timeZoneId, 'HH:mm');
}

/** Refeição pendente mais próxima com `dueAtUtc` em [agora, agora + 15 min]. */
function upcomingMeal(meals: readonly NotificationMeal[], nowMs: number): NotificationMeal | undefined {
  let best: { meal: NotificationMeal; due: number } | undefined;
  for (const meal of meals) {
    const due = Date.parse(meal.dueAtUtc);
    if (due < nowMs || due - nowMs > MEAL_WINDOW_MS) continue;
    if (best === undefined || due < best.due) best = { meal, due };
  }
  return best?.meal;
}

/**
 * Água fora das janelas de refeição; refeição a até 15 min ⇒ "Almoço às 12:30"
 * com "Já comi" / "Mais tarde". Sempre com "atualizado às HH:MM".
 */
export function buildDayNotification(state: DayNotificationState, nowUtc: IsoUtc): DayNotificationContent {
  const updated = `atualizado às ${hhmm(state.updatedAtUtc, state.timeZoneId)}`;
  const meal = upcomingMeal(state.meals, Date.parse(nowUtc));
  const base = { tag: DAY_NOTIFICATION_TAG, silent: true as const, data: state };

  if (meal !== undefined) {
    return {
      ...base,
      title: state.hideDetails
        ? PRIVATE_NOTIFICATION_TITLE
        : `${meal.label} às ${hhmm(meal.dueAtUtc, state.timeZoneId)}`,
      body: updated,
      actions: [
        { action: encodeAction({ type: 'meal_eaten', scheduleId: meal.scheduleId }), title: 'Já comi' },
        { action: encodeAction({ type: 'meal_later', scheduleId: meal.scheduleId }), title: 'Mais tarde' },
      ],
    };
  }

  const { waterTotalMl, waterGoalMl } = state;
  const title = state.hideDetails
    ? PRIVATE_NOTIFICATION_TITLE
    : waterGoalMl !== undefined && waterGoalMl > 0
      ? `Água hoje: ${INT_FMT.format(waterTotalMl)} de ${ml(waterGoalMl)}`
      : `Água hoje: ${ml(waterTotalMl)}`;
  const lines = !state.hideDetails && state.pendingLine ? [state.pendingLine, updated] : [updated];
  return {
    ...base,
    title,
    body: lines.join('\n'),
    actions: state.amountsMl.map((amountMl) => ({
      action: encodeAction({ type: 'water', amountMl }),
      title: `+${ml(amountMl)}`,
    })),
  };
}

const ACTION_RE = /^(water|meal_eaten|meal_later):(.+)$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;

/** Codifica/decodifica o `action` dos botões ("water:250", "meal_eaten:<id>"). */
export function encodeAction(action: NotificationAction): string {
  return action.type === 'water' ? `water:${action.amountMl}` : `${action.type}:${action.scheduleId}`;
}

export function decodeAction(raw: string): NotificationAction | undefined {
  const match = ACTION_RE.exec(raw);
  if (!match) return undefined;
  const [, type, value] = match as unknown as [string, NotificationAction['type'], string];
  if (type === 'water') {
    if (!POSITIVE_INT_RE.test(value)) return undefined;
    const amountMl = Number(value);
    return Number.isSafeInteger(amountMl) ? { type, amountMl } : undefined;
  }
  return { type, scheduleId: value };
}

/**
 * Aplica um toque no SW: soma a água (virada do dia ⇒ o total recomeça no dia
 * novo e o primeiro toque já conta nele), tira a refeição comida/adiada da lista.
 */
export function applyNotificationAction(
  state: DayNotificationState,
  action: NotificationAction,
  nowUtc: IsoUtc,
): DayNotificationState {
  if (action.type === 'water' && !(Number.isInteger(action.amountMl) && action.amountMl > 0)) {
    throw new Error('A quantidade de água deve ser um número inteiro de ml maior que zero.');
  }
  const today = utcToLocalDate(nowUtc, state.timeZoneId);
  let next: DayNotificationState = { ...state, meals: [...state.meals], updatedAtUtc: nowUtc };
  if (today !== state.localDate) {
    // Virada do dia: nada do dia anterior vale no dia novo.
    next = { ...next, localDate: today, waterTotalMl: 0, meals: [] };
    delete next.pendingLine;
  }
  if (action.type === 'water') return { ...next, waterTotalMl: next.waterTotalMl + action.amountMl };
  return { ...next, meals: next.meals.filter((m) => m.scheduleId !== action.scheduleId) };
}
