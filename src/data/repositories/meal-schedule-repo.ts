import { effectiveMeals, nextMealAfter, type EffectiveMeal, type MealDayStatus, type MealSchedule } from '../../domain/meal-schedule';
import { MEAL_TYPES, itemTotals, validateName, type MealItem, type MealRecord, type MealTemplateItem } from '../../domain/nutrition';
import { expandPlan, validateRule } from '../../domain/recurrence';
import { deviceTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, RecurrencePlan, TimeZoneId } from '../../domain/types';
import type { RotinaDB } from '../db';

export type NewMealSchedule = Omit<MealSchedule, 'id' | 'recurrencePlanId' | 'createdAtUtc' | 'updatedAtUtc'> & {
  rule: RecurrencePlan['rule'];
};

const MINUTE_MS = 60_000;
/** No máximo 3 lembretes do Calendário por horário (H22; padrão 15, 5 e 0). */
export const MAX_MEAL_REMINDERS = 3;

function assertLocalDate(date: LocalDate): void {
  if (!isLocalDate(date)) throw new Error(`Data inválida: "${date}" (use AAAA-MM-DD).`);
}

function validateSchedule(input: NewMealSchedule): string[] {
  const errors: string[] = [];
  if (!MEAL_TYPES.includes(input.mealType)) errors.push(`Tipo de refeição desconhecido: "${input.mealType}".`);
  errors.push(...validateName(input.label, 'O nome da refeição'));
  if (!input.remindersMinutesBefore.every((m) => Number.isInteger(m) && m >= 0)) {
    errors.push('Os lembretes devem ser minutos inteiros, a partir de 0.');
  }
  if (input.remindersMinutesBefore.length > MAX_MEAL_REMINDERS) {
    errors.push(`No máximo ${MAX_MEAL_REMINDERS} lembretes por horário.`);
  }
  if (!input.plannedItems.every((i) => Number.isInteger(i.defaultQuantityMilli) && i.defaultQuantityMilli > 0)) {
    errors.push('A quantidade de cada item planejado deve ser maior que zero.');
  }
  const rule = validateRule(input.rule);
  if (!rule.ok) errors.push(...rule.errors);
  return errors;
}

/** Item planejado → item gravado, com os totais calculados (half-up, como no resto da Alimentação). */
function mealItemOf(mealRecordId: string, planned: MealTemplateItem): MealItem {
  const item: MealItem = {
    id: crypto.randomUUID(),
    mealRecordId,
    foodNameSnapshot: planned.foodNameSnapshot,
    baseQuantityMilliSnapshot: planned.baseQuantityMilliSnapshot,
    baseUnitSnapshot: planned.baseUnitSnapshot,
    perBaseSnapshot: { ...planned.perBaseSnapshot },
    consumedQuantityMilli: planned.defaultQuantityMilli,
    totals: itemTotals(planned, planned.defaultQuantityMilli),
  };
  if (planned.foodId !== undefined) item.foodId = planned.foodId;
  return item;
}

/** Horários juntados (direta ou em cadeia) na refeição `scheduleId`, na ordem do dia. */
function mergedInto(meals: readonly EffectiveMeal[], statuses: readonly MealDayStatus[], scheduleId: string): string[] {
  const statusOf = new Map(statuses.map((s) => [s.scheduleId, s]));
  const finalTarget = (id: string): string | undefined => {
    const seen = new Set<string>();
    let current = id;
    for (;;) {
      const status = statusOf.get(current);
      if (status?.state !== 'merged' || seen.has(current)) return current === id ? undefined : current;
      seen.add(current);
      if (status.mergedIntoScheduleId === undefined) return undefined;
      current = status.mergedIntoScheduleId;
    }
  };
  return meals.filter((m) => m.state === 'merged' && finalTarget(m.schedule.id) === scheduleId).map((m) => m.schedule.id);
}

/**
 * Refeições com horário (H22/H23). Horário em `recurrencePlans`
 * (`moduleType: 'meal'`), o resto em `mealSchedules`, e o que aconteceu em cada
 * dia em `mealDayStatus` (um registro por horário e dia).
 */
export class MealScheduleRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Horários ativos (sem os arquivados), cada um com o seu plano de recorrência. */
  async list(): Promise<Array<{ schedule: MealSchedule; plan: RecurrencePlan }>> {
    const { db } = this;
    return db.transaction('r', db.mealSchedules, db.recurrencePlans, async () => {
      const schedules = await this.activeSchedules();
      const plans = await db.recurrencePlans.bulkGet(schedules.map((s) => s.recurrencePlanId));
      return schedules.flatMap((schedule, i) => {
        const plan = plans[i];
        return plan ? [{ schedule, plan }] : [];
      });
    });
  }

  /** Cria plano de recorrência + horário numa transação. Com `id` existente, edita os dois. */
  async save(input: NewMealSchedule & { id?: string }, nowUtc: IsoUtc): Promise<MealSchedule> {
    const errors = validateSchedule(input);
    if (errors.length > 0) throw new Error(errors.join(' '));
    const { db } = this;
    return db.transaction('rw', db.profile, db.mealSchedules, db.recurrencePlans, async () => {
      const previous = input.id === undefined ? undefined : await db.mealSchedules.get(input.id);
      const previousPlan = previous ? await db.recurrencePlans.get(previous.recurrencePlanId) : undefined;

      let plan: RecurrencePlan;
      if (previousPlan) {
        plan = { ...previousPlan, rule: input.rule };
      } else {
        const timeZoneId = await this.timeZone();
        plan = {
          id: crypto.randomUUID(),
          moduleType: 'meal',
          rule: input.rule,
          anchorDate: utcToLocalDate(nowUtc, timeZoneId),
          timeZoneId,
          enabled: true,
        };
      }

      const schedule: MealSchedule = {
        id: previous?.id ?? input.id ?? crypto.randomUUID(),
        recurrencePlanId: plan.id,
        mealType: input.mealType,
        label: input.label.trim(),
        plannedItems: input.plannedItems.map((i) => ({ ...i, perBaseSnapshot: { ...i.perBaseSnapshot } })),
        remindersMinutesBefore: [...input.remindersMinutesBefore],
        createdAtUtc: previous?.createdAtUtc ?? nowUtc,
        updatedAtUtc: nowUtc,
      };
      if (previous?.archivedAt !== undefined) schedule.archivedAt = previous.archivedAt;

      await db.recurrencePlans.put(plan);
      await db.mealSchedules.put(schedule);
      return schedule;
    });
  }

  async archive(id: string, nowUtc: IsoUtc): Promise<void> {
    const updated = await this.db.mealSchedules.update(id, { archivedAt: nowUtc, updatedAtUtc: nowUtc });
    if (updated === 0) throw new Error(`Horário de refeição não encontrado: ${id}.`);
  }

  /** Refeições do dia com adiamentos e junções aplicados. */
  async day(date: LocalDate): Promise<EffectiveMeal[]> {
    assertLocalDate(date);
    const { db } = this;
    return db.transaction('r', [db.mealSchedules, db.recurrencePlans, db.mealDayStatus, db.workoutSessions], async () =>
      (await this.dayState(date)).meals,
    );
  }

  /** "Já comi": grava a refeição com os itens planejados (e os juntados) e marca 'eaten'. Idempotente. */
  async markEaten(scheduleId: string, date: LocalDate, nowUtc: IsoUtc): Promise<MealRecord> {
    assertLocalDate(date);
    const { db } = this;
    return db.transaction(
      'rw',
      [db.mealSchedules, db.recurrencePlans, db.mealDayStatus, db.workoutSessions, db.mealRecords, db.mealItems],
      async () => {
        const { meals, statuses } = await this.dayState(date);
        const status = statuses.find((s) => s.scheduleId === scheduleId);
        if (status?.state === 'eaten' && status.mealRecordId !== undefined) {
          const existing = await db.mealRecords.get(status.mealRecordId);
          if (existing) return existing;
        }
        const meal = this.mealOf(meals, scheduleId, date);
        if (meal.state === 'merged') throw new Error('Esta refeição foi juntada com outra; registre a outra.');

        const merged = mergedInto(meals, statuses, scheduleId);
        const record: MealRecord = {
          id: crypto.randomUUID(),
          mealType: meal.schedule.mealType,
          mealScheduleId: scheduleId,
          occurredAtUtc: nowUtc,
          localDate: date,
          timeZoneId: meal.occurrence.timeZoneId,
          createdAtUtc: nowUtc,
        };
        if (meal.schedule.mealType === 'other') record.customName = meal.schedule.label;
        if (merged.length > 0) record.mergedScheduleIds = merged;

        await db.mealRecords.add(record);
        await db.mealItems.bulkAdd(meal.items.map((i) => mealItemOf(record.id, i)));
        await this.putStatus(status, { scheduleId, localDate: date, state: 'eaten', mealRecordId: record.id, updatedAtUtc: nowUtc });
        return record;
      },
    );
  }

  /**
   * "Mais tarde" (+30 min) ou "Deixar para depois" (+30/+60 min ou fim do treino).
   * "+N min" conta a partir do horário efetivo, mas nunca de antes de agora.
   */
  async postpone(
    scheduleId: string,
    date: LocalDate,
    to: { minutes: number } | { afterWorkoutSessionId: string },
    nowUtc: IsoUtc,
  ): Promise<void> {
    assertLocalDate(date);
    if ('minutes' in to && (!Number.isInteger(to.minutes) || to.minutes <= 0)) {
      throw new Error('O adiamento deve ser um número inteiro de minutos, maior que zero.');
    }
    const { db } = this;
    await db.transaction('rw', [db.mealSchedules, db.recurrencePlans, db.mealDayStatus, db.workoutSessions], async () => {
      const { meals, statuses } = await this.dayState(date);
      const meal = this.mealOf(meals, scheduleId, date);
      if (meal.state === 'eaten' || meal.state === 'merged') throw new Error('Esta refeição já foi registrada ou juntada.');
      const status = statuses.find((s) => s.scheduleId === scheduleId);

      if ('afterWorkoutSessionId' in to) {
        if (!(await db.workoutSessions.get(to.afterWorkoutSessionId))) {
          throw new Error(`Sessão de treino não encontrada: ${to.afterWorkoutSessionId}.`);
        }
        await this.putStatus(status, {
          scheduleId,
          localDate: date,
          state: 'postponed',
          afterWorkoutSessionId: to.afterWorkoutSessionId,
          updatedAtUtc: nowUtc,
        });
        return;
      }
      const now = Date.parse(nowUtc);
      const base = meal.dueAtUtc === undefined ? now : Math.max(Date.parse(meal.dueAtUtc), now);
      await this.putStatus(status, {
        scheduleId,
        localDate: date,
        state: 'postponed',
        postponedToUtc: new Date(base + to.minutes * MINUTE_MS).toISOString(),
        updatedAtUtc: nowUtc,
      });
    });
  }

  /** "Juntar com a próxima": a refeição some do dia e os itens vão para a próxima pendente. */
  async mergeIntoNext(scheduleId: string, date: LocalDate, nowUtc: IsoUtc): Promise<void> {
    assertLocalDate(date);
    const { db } = this;
    await db.transaction('rw', [db.mealSchedules, db.recurrencePlans, db.mealDayStatus, db.workoutSessions], async () => {
      const { meals, statuses } = await this.dayState(date);
      const meal = this.mealOf(meals, scheduleId, date);
      if (meal.state === 'eaten' || meal.state === 'merged') throw new Error('Esta refeição já foi registrada ou juntada.');
      const target = nextMealAfter(meals, scheduleId);
      if (!target) throw new Error('Não há uma próxima refeição pendente hoje para juntar.');
      await this.putStatus(
        statuses.find((s) => s.scheduleId === scheduleId),
        { scheduleId, localDate: date, state: 'merged', mergedIntoScheduleId: target.schedule.id, updatedAtUtc: nowUtc },
      );
    });
  }

  // ---- internos (chamados dentro de uma transação que já inclui as tabelas) ----

  private async activeSchedules(): Promise<MealSchedule[]> {
    return this.db.mealSchedules.filter((s) => s.archivedAt === undefined).toArray();
  }

  private async timeZone(): Promise<TimeZoneId> {
    return (await this.db.profile.get('singleton'))?.timeZoneId ?? deviceTimeZone();
  }

  private async dayState(date: LocalDate): Promise<{ meals: EffectiveMeal[]; statuses: MealDayStatus[] }> {
    const { db } = this;
    const schedules = await this.activeSchedules();
    const plans = (await db.recurrencePlans.bulkGet(schedules.map((s) => s.recurrencePlanId))).filter(
      (p): p is RecurrencePlan => p !== undefined && p.moduleType === 'meal',
    );
    const occurrences = plans.flatMap((p) => expandPlan(p, date, date));
    const statuses = await db.mealDayStatus.where('localDate').equals(date).toArray();
    const sessionIds = statuses.flatMap((s) => (s.afterWorkoutSessionId === undefined ? [] : [s.afterWorkoutSessionId]));
    const sessions = await db.workoutSessions.bulkGet(sessionIds);
    const workoutEndsAtUtc: Record<string, IsoUtc | undefined> = {};
    sessions.forEach((session, i) => {
      const id = sessionIds[i];
      if (id !== undefined) workoutEndsAtUtc[id] = session?.endedAtUtc;
    });
    return { meals: effectiveMeals({ schedules, occurrences, statuses, workoutEndsAtUtc }), statuses };
  }

  private mealOf(meals: readonly EffectiveMeal[], scheduleId: string, date: LocalDate): EffectiveMeal {
    const meal = meals.find((m) => m.schedule.id === scheduleId);
    if (!meal) throw new Error(`Horário de refeição não encontrado em ${date}: ${scheduleId}.`);
    return meal;
  }

  /** Um registro por (horário, dia): reaproveita o id do estado anterior, se houver. */
  private async putStatus(previous: MealDayStatus | undefined, next: Omit<MealDayStatus, 'id'>): Promise<void> {
    await this.db.mealDayStatus.put({ ...next, id: previous?.id ?? crypto.randomUUID() });
  }
}
