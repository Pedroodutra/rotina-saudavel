import type { MealTemplateItem, MealType } from './nutrition';
import type { IsoUtc, LocalDate, LocalTime, Occurrence } from './types';

/**
 * Refeições com horário (H22/H23). O "quando" mora num `RecurrencePlan`
 * (`moduleType: 'meal'`), como água e remédios; aqui ficam o que é a refeição,
 * os itens planejados e os lembretes do Calendário.
 */

/** Lembretes do `.ics` (3 VALARM silenciosos): 15 min antes, 5 min antes e na hora. */
export const DEFAULT_MEAL_REMINDERS_MINUTES: readonly number[] = [15, 5, 0];
/** A notificação troca água → refeição quando a refeição está a até 15 min. */
export const MEAL_NOTIFICATION_WINDOW_MINUTES = 15;
/** "Mais tarde" na notificação. */
export const POSTPONE_NOTIFICATION_MINUTES = 30;
/** Opções de "Deixar para depois" durante o treino (além de "fim do treino"). */
export const POSTPONE_OPTIONS_MINUTES = [30, 60] as const;

export interface MealSchedule {
  id: string;
  recurrencePlanId: string;
  mealType: MealType;
  /** Nome exibido ("Almoço", "Lanche da tarde"). */
  label: string;
  plannedItems: MealTemplateItem[];
  remindersMinutesBefore: number[];
  createdAtUtc: IsoUtc;
  updatedAtUtc: IsoUtc;
  archivedAt?: IsoUtc;
}

/** O que aconteceu com a refeição NAQUELE dia. Um registro por (horário, dia). */
export interface MealDayStatus {
  id: string;
  scheduleId: string;
  localDate: LocalDate;
  state: 'eaten' | 'postponed' | 'merged';
  /** postponed: novo horário. */
  postponedToUtc?: IsoUtc;
  /** postponed "para o fim do treino": vale o `endedAtUtc` dessa sessão. */
  afterWorkoutSessionId?: string;
  /** merged: refeição que recebeu os itens. */
  mergedIntoScheduleId?: string;
  /** eaten: refeição gravada. */
  mealRecordId?: string;
  updatedAtUtc: IsoUtc;
}

/** Refeição do dia já com ajustes aplicados (o que Hoje e a notificação mostram). */
export interface EffectiveMeal {
  schedule: MealSchedule;
  occurrence: Occurrence;
  /** Horário efetivo (adiado ou o do plano); `undefined` = "depois do treino" ainda em andamento. */
  dueAtUtc: IsoUtc | undefined;
  /** "Jantar (com lanche)" quando outra foi juntada a esta. */
  displayLabel: string;
  /** Itens desta e das juntadas a ela. */
  items: MealTemplateItem[];
  state: 'pending' | 'eaten' | 'postponed' | 'merged';
  afterWorkout: boolean;
}

export function effectiveMeals(_input: {
  schedules: readonly MealSchedule[];
  occurrences: readonly Occurrence[];
  statuses: readonly MealDayStatus[];
  /** Fim das sessões referidas em `afterWorkoutSessionId`, quando já terminaram. */
  workoutEndsAtUtc: Readonly<Record<string, IsoUtc | undefined>>;
}): EffectiveMeal[] {
  // SCAFFOLD: substituir em T-317
  throw new Error('não implementado');
}

/** Refeição pendente a até `MEAL_NOTIFICATION_WINDOW_MINUTES` de `nowUtc` (a mais próxima). */
export function upcomingMeal(_meals: readonly EffectiveMeal[], _nowUtc: IsoUtc): EffectiveMeal | undefined {
  // SCAFFOLD: substituir em T-317
  throw new Error('não implementado');
}

/** A próxima refeição pendente do dia depois de `scheduleId` (destino de "Juntar com a próxima"). */
export function nextMealAfter(_meals: readonly EffectiveMeal[], _scheduleId: string): EffectiveMeal | undefined {
  // SCAFFOLD: substituir em T-317
  throw new Error('não implementado');
}

/** "Jantar (com lanche)". */
export function mergedLabel(_target: string, _merged: readonly string[]): string {
  // SCAFFOLD: substituir em T-317
  throw new Error('não implementado');
}

/** Horário do plano em HH:MM para os textos ("Almoço às 12:30"). */
export function mealTimeLabel(_meal: EffectiveMeal, _timeZoneId: string): LocalTime {
  // SCAFFOLD: substituir em T-317
  throw new Error('não implementado');
}
