import { POSTPONE_NOTIFICATION_MINUTES } from '../domain/meal-schedule';
import { utcToLocalDate } from '../domain/time';
import type { RotinaDB } from './db';
import { eventOccurrenceKey, MAX_EVENT_ATTEMPTS, type EventQueueDB, type QueuedEvent } from './event-queue';
import { MealScheduleRepository } from './repositories/meal-schedule-repo';
import { WaterRepository } from './repositories/water-repo';

/**
 * Leva a fila do SW para o banco principal (página, nunca o SW):
 * água ⇒ `waterLogs` (`source: 'notification'`, `occurrenceKey: notif:<id>`);
 * "Já comi" / "Mais tarde" ⇒ `MealScheduleRepository`. Evento já consolidado
 * (ConstraintError no índice único) só sai da fila. Devolve quantos entraram.
 *
 * Os dois bancos não têm transação em comum: cada evento é gravado no banco
 * principal e só depois sai da fila. Se a página cair no meio, o evento volta na
 * consolidação seguinte e é reconhecido como já aplicado.
 */
export class EventConsolidator {
  private readonly water: WaterRepository;
  private readonly meals: MealScheduleRepository;

  constructor(
    private readonly db: RotinaDB,
    private readonly queue: EventQueueDB,
  ) {
    this.water = new WaterRepository(db);
    this.meals = new MealScheduleRepository(db);
  }

  /**
   * `_nowUtc` fica na assinatura por simetria com o resto da camada; cada
   * evento usa o instante e o fuso do toque. Um evento que falha continua na
   * fila (os outros seguem) com `attempts` + 1; na falha número
   * `MAX_EVENT_ATTEMPTS` ele é descartado. A primeira falha é relançada no fim.
   */
  async consolidate(_nowUtc: string): Promise<number> {
    const events = await this.queue.events.orderBy('occurredAtUtc').toArray();
    let applied = 0;
    let firstError: unknown;
    for (const event of events) {
      try {
        if (await this.apply(event)) applied += 1;
        await this.queue.events.delete(event.id);
      } catch (error) {
        firstError ??= error;
        await this.recordFailure(event);
      }
    }
    if (firstError !== undefined) throw firstError;
    return applied;
  }

  /** Conta a falha no próprio registro da fila; na última tentativa, descarta o evento. */
  private async recordFailure(event: QueuedEvent): Promise<void> {
    const attempts = (event.attempts ?? 0) + 1;
    try {
      if (attempts >= MAX_EVENT_ATTEMPTS) await this.queue.events.delete(event.id);
      else await this.queue.events.update(event.id, { attempts });
    } catch {
      // A fila também falhou: o evento fica como estava e volta na próxima consolidação.
    }
  }

  /** Grava um evento; `false` quando ele já tinha sido aplicado (ou não tem mais efeito). */
  private async apply(event: QueuedEvent): Promise<boolean> {
    const date = utcToLocalDate(event.occurredAtUtc, event.timeZoneId);
    switch (event.type) {
      case 'water':
        return this.applyWater(event);
      case 'meal_eaten':
        return this.applyMeal(event.scheduleId, date, async (meal) => {
          if (meal.state === 'eaten' || meal.state === 'merged') return false;
          await this.meals.markEaten(event.scheduleId, date, event.occurredAtUtc);
          return true;
        });
      case 'meal_later':
        return this.applyMeal(event.scheduleId, date, async (meal) => {
          if (meal.state === 'eaten' || meal.state === 'merged') return false;
          if (await this.alreadyPostponedBy(event.scheduleId, date, event.occurredAtUtc)) return false;
          await this.meals.postpone(event.scheduleId, date, { minutes: POSTPONE_NOTIFICATION_MINUTES }, event.occurredAtUtc);
          return true;
        });
    }
  }

  private async applyWater(event: Extract<QueuedEvent, { type: 'water' }>): Promise<boolean> {
    const { db } = this;
    const occurrenceKey = eventOccurrenceKey(event.id);
    return db.transaction('rw', db.waterLogs, async () => {
      if ((await db.waterLogs.where('occurrenceKey').equals(occurrenceKey).count()) > 0) return false;
      await this.water.addLog({
        amountMl: event.amountMl,
        occurredAtUtc: event.occurredAtUtc,
        timeZoneId: event.timeZoneId,
        source: 'notification',
        occurrenceKey,
      });
      return true;
    });
  }

  /** Horário que não existe mais no dia (arquivado, regra mudou) não tem efeito: o evento só sai da fila. */
  private async applyMeal(
    scheduleId: string,
    date: string,
    run: (meal: { state: string }) => Promise<boolean>,
  ): Promise<boolean> {
    const { db } = this;
    // Leitura e gravação na mesma transação: duas abas consolidando juntas não aplicam o toque duas vezes.
    return db.transaction(
      'rw',
      [db.mealSchedules, db.recurrencePlans, db.mealDayStatus, db.workoutSessions, db.mealRecords, db.mealItems],
      async () => {
        const meal = (await this.meals.day(date)).find((m) => m.schedule.id === scheduleId);
        return meal === undefined ? false : run(meal);
      },
    );
  }

  /** O adiamento deste toque já foi gravado (mesmo instante como `updatedAtUtc`). */
  private async alreadyPostponedBy(scheduleId: string, date: string, occurredAtUtc: string): Promise<boolean> {
    const status = await this.db.mealDayStatus.where('[scheduleId+localDate]').equals([scheduleId, date]).first();
    return status?.state === 'postponed' && status.updatedAtUtc === occurredAtUtc;
  }
}
