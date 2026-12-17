import { formatInTimeZone } from 'date-fns-tz';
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

const MINUTE_MS = 60_000;

/** Pendente = ainda vai ser comida hoje (no horário do plano ou adiada). */
function isPending(meal: EffectiveMeal): boolean {
  return meal.state === 'pending' || meal.state === 'postponed';
}

/**
 * Refeições do dia com os ajustes aplicados, na ordem do horário do plano.
 * Ocorrências sem horário de refeição correspondente são ignoradas. Junções em
 * cadeia (café → lanche → jantar) levam os itens até a refeição que não foi juntada.
 */
export function effectiveMeals(input: {
  schedules: readonly MealSchedule[];
  occurrences: readonly Occurrence[];
  statuses: readonly MealDayStatus[];
  /** Fim das sessões referidas em `afterWorkoutSessionId`, quando já terminaram. */
  workoutEndsAtUtc: Readonly<Record<string, IsoUtc | undefined>>;
}): EffectiveMeal[] {
  const byPlan = new Map(input.schedules.map((s) => [s.recurrencePlanId, s]));
  const statusOf = (scheduleId: string, localDate: LocalDate): MealDayStatus | undefined =>
    input.statuses.find((st) => st.scheduleId === scheduleId && st.localDate === localDate);

  const base = input.occurrences
    .flatMap((occurrence) => {
      const schedule = byPlan.get(occurrence.planId);
      return schedule ? [{ schedule, occurrence, status: statusOf(schedule.id, occurrence.localDate) }] : [];
    })
    .sort((a, b) => Date.parse(a.occurrence.scheduledAtUtc) - Date.parse(b.occurrence.scheduledAtUtc));

  /** Refeição do mesmo dia que recebe os itens de `entry` (segue a cadeia de junções). */
  const finalTarget = (entry: (typeof base)[number]): (typeof base)[number] | undefined => {
    const seen = new Set<string>();
    let current = entry;
    while (current.status?.state === 'merged' && !seen.has(current.schedule.id)) {
      seen.add(current.schedule.id);
      const targetId = current.status.mergedIntoScheduleId;
      const next = base.find((b) => b.schedule.id === targetId && b.occurrence.localDate === entry.occurrence.localDate);
      if (!next) return undefined;
      current = next;
    }
    return current === entry ? undefined : current;
  };

  const mergedInto = new Map<(typeof base)[number], Array<(typeof base)[number]>>();
  for (const entry of base) {
    const target = finalTarget(entry);
    if (target) mergedInto.set(target, [...(mergedInto.get(target) ?? []), entry]);
  }

  return base.map((entry): EffectiveMeal => {
    const { schedule, occurrence, status } = entry;
    const merged = mergedInto.get(entry) ?? [];
    const afterWorkout = status?.state === 'postponed' && status.afterWorkoutSessionId !== undefined;
    let dueAtUtc: IsoUtc | undefined = occurrence.scheduledAtUtc;
    if (status?.state === 'postponed') {
      dueAtUtc = afterWorkout
        ? input.workoutEndsAtUtc[status.afterWorkoutSessionId ?? '']
        : (status.postponedToUtc ?? occurrence.scheduledAtUtc);
    }
    return {
      schedule,
      occurrence,
      dueAtUtc,
      displayLabel: mergedLabel(schedule.label, merged.map((m) => m.schedule.label)),
      items: [...schedule.plannedItems, ...merged.flatMap((m) => m.schedule.plannedItems)],
      state: status?.state ?? 'pending',
      afterWorkout,
    };
  });
}

/** Refeição pendente a até `MEAL_NOTIFICATION_WINDOW_MINUTES` de `nowUtc` (a mais próxima). */
export function upcomingMeal(meals: readonly EffectiveMeal[], nowUtc: IsoUtc): EffectiveMeal | undefined {
  const now = Date.parse(nowUtc);
  const windowMs = MEAL_NOTIFICATION_WINDOW_MINUTES * MINUTE_MS;
  let best: { meal: EffectiveMeal; untilMs: number } | undefined;
  for (const meal of meals) {
    if (!isPending(meal) || meal.dueAtUtc === undefined) continue;
    const untilMs = Date.parse(meal.dueAtUtc) - now;
    if (untilMs < 0 || untilMs > windowMs) continue;
    if (!best || untilMs < best.untilMs) best = { meal, untilMs };
  }
  return best?.meal;
}

/** A próxima refeição pendente do dia depois de `scheduleId` (destino de "Juntar com a próxima"). */
export function nextMealAfter(meals: readonly EffectiveMeal[], scheduleId: string): EffectiveMeal | undefined {
  const index = meals.findIndex((m) => m.schedule.id === scheduleId);
  if (index < 0) return undefined;
  const { localDate } = meals[index]?.occurrence ?? {};
  return meals.slice(index + 1).find((m) => isPending(m) && m.occurrence.localDate === localDate);
}

/** "Jantar (com lanche)"; com várias: "Jantar (com lanche e café da tarde)". */
export function mergedLabel(target: string, merged: readonly string[]): string {
  if (merged.length === 0) return target;
  const names = merged.map((name) => name.toLocaleLowerCase('pt-BR'));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
  return `${target} (com ${list})`;
}

/** Horário do plano em HH:MM para os textos ("Almoço às 12:30"). */
export function mealTimeLabel(meal: EffectiveMeal, timeZoneId: string): LocalTime {
  return formatInTimeZone(new Date(meal.occurrence.scheduledAtUtc), timeZoneId, 'HH:mm');
}
