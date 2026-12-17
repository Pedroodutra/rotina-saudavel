import { buildDaySummary, type DaySummary, type DaySummaryInput } from '../../domain/day-summary';
import {
  DEFAULT_NOTIFICATION_AMOUNTS_ML,
  type DayNotificationState,
  type NotificationMeal,
} from '../../domain/day-notification';
import { mealTimeLabel } from '../../domain/meal-schedule';
import { streakOf, type Streak } from '../../domain/streak';
import { expandPlan } from '../../domain/recurrence';
import { deviceTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, RecurrencePlan, TimeZoneId } from '../../domain/types';
import { dailyWaterTotal } from '../../domain/water';
import type { RotinaDB } from '../db';
import { MealScheduleRepository } from './meal-schedule-repo';
import { TrainingRepository } from './training-repo';
import { WaterRepository } from './water-repo';

function assertLocalDate(date: LocalDate): void {
  if (!isLocalDate(date)) throw new Error(`Data inválida: "${date}" (use AAAA-MM-DD).`);
}

/** Tabelas lidas pelo resumo do dia (e pela notificação, que o inclui). */
const SUMMARY_TABLES = [
  'profile',
  'waterSettings',
  'waterLogs',
  'mealSchedules',
  'recurrencePlans',
  'mealDayStatus',
  'workoutSessions',
  'medicationPlans',
  'medicationLogs',
  'trainingPlans',
  'trainingQueue',
] as const;

/**
 * Junta água, refeições com horário, remédios e treino do dia (H23) e monta o
 * estado da notificação (H21/H22). Só lê.
 */
export class DaySummaryRepository {
  // Repositórios só de leitura sobre o mesmo banco (as transações deles entram na daqui).
  private readonly meals: MealScheduleRepository;
  private readonly waterRepo: WaterRepository;
  private readonly trainingRepo: TrainingRepository;

  constructor(private readonly db: RotinaDB) {
    this.meals = new MealScheduleRepository(db);
    this.waterRepo = new WaterRepository(db);
    this.trainingRepo = new TrainingRepository(db);
  }

  /** O resumo só depende do dia; `nowUtc` fica por simetria com `notificationState`. */
  async summary(date: LocalDate, _nowUtc: IsoUtc): Promise<DaySummary> {
    assertLocalDate(date);
    const { db } = this;
    const input = await db.transaction(
      'r',
      SUMMARY_TABLES.map((t) => db.table(t)),
      async (): Promise<DaySummaryInput> => {
        const timeZoneId = await this.timeZone();
        return {
          date,
          water: await this.water(date, timeZoneId),
          meals: await this.meals.day(date),
          medications: await this.medications(date),
          training: await this.training(date, timeZoneId),
        };
      },
    );
    return buildDaySummary(input);
  }

  /** Dias seguidos com algum registro (só lido quando o contador está ligado). */
  async streak(today: LocalDate): Promise<Streak> {
    assertLocalDate(today);
    const { db } = this;
    const dates = await db.transaction(
      'r',
      [db.profile, db.waterLogs, db.mealRecords, db.medicationLogs, db.workoutSessions],
      async () => {
        const timeZoneId = await this.timeZone();
        const local = (utc: IsoUtc): LocalDate => utcToLocalDate(utc, timeZoneId);
        const [water, meals, medications, sessions] = await Promise.all([
          db.waterLogs.toArray(),
          db.mealRecords.toArray(),
          db.medicationLogs.toArray(),
          db.workoutSessions.where('status').equals('completed').toArray(),
        ]);
        return [
          ...water.map((w) => local(w.occurredAtUtc)),
          ...meals.map((m) => m.localDate),
          ...medications.map((m) => local(m.recordedAtUtc)),
          ...sessions.map((s) => local(s.endedAtUtc ?? s.startedAtUtc)),
        ];
      },
    );
    return streakOf(dates, today);
  }

  /** Estado da notificação do dia (preferências + resumo + refeições pendentes). */
  async notificationState(date: LocalDate, nowUtc: IsoUtc): Promise<DayNotificationState> {
    assertLocalDate(date);
    const { db } = this;
    // Uma transação só (o `summary` entra nela): resumo e refeições do mesmo instante.
    return db.transaction('r', SUMMARY_TABLES.map((t) => db.table(t)), async (): Promise<DayNotificationState> => {
      const profile = await db.profile.get('singleton');
      const timeZoneId = profile?.timeZoneId ?? deviceTimeZone();
      const prefs = profile?.dayNotification;
      const summary = await this.summary(date, nowUtc);
      const water = await this.water(date, timeZoneId);
      const meals = (await this.meals.day(date))
        .flatMap((m): NotificationMeal[] =>
          (m.state === 'pending' || m.state === 'postponed') && m.dueAtUtc !== undefined
            ? [{ scheduleId: m.schedule.id, label: m.displayLabel, time: mealTimeLabel(m, timeZoneId), dueAtUtc: m.dueAtUtc }]
            : [],
        )
        .sort((a, b) => Date.parse(a.dueAtUtc) - Date.parse(b.dueAtUtc));
      return {
        version: 1,
        localDate: date,
        timeZoneId,
        waterTotalMl: water.totalMl,
        ...(water.goalMl !== undefined ? { waterGoalMl: water.goalMl } : {}),
        amountsMl: prefs ? [prefs.amountsMl[0], prefs.amountsMl[1]] : DEFAULT_NOTIFICATION_AMOUNTS_ML,
        meals,
        ...(summary.pendingLine !== undefined ? { pendingLine: summary.pendingLine } : {}),
        hideDetails: prefs?.hideDetails ?? true,
        updatedAtUtc: nowUtc,
      };
    });
  }

  // ---- internos (chamados dentro de uma transação que já inclui as tabelas) ----

  private async timeZone(): Promise<TimeZoneId> {
    return (await this.db.profile.get('singleton'))?.timeZoneId ?? deviceTimeZone();
  }

  private async water(date: LocalDate, timeZoneId: TimeZoneId): Promise<DaySummaryInput['water']> {
    const totalMl = dailyWaterTotal(await this.waterRepo.logsOn(date, timeZoneId), date, timeZoneId);
    const goalMl = (await this.db.waterSettings.get('singleton'))?.dailyGoalMl;
    return goalMl === undefined ? { totalMl } : { totalMl, goalMl };
  }

  /** "Feito" = registro `taken` ou `taken_late` da ocorrência do dia; "respondido" = qualquer registro. */
  private async medications(date: LocalDate): Promise<DaySummaryInput['medications']> {
    const { db } = this;
    const plans = await db.medicationPlans.filter((p) => p.archivedAt === undefined).toArray();
    const recurrences = (await db.recurrencePlans.bulkGet(plans.map((p) => p.recurrencePlanId))).filter(
      (r): r is RecurrencePlan => r !== undefined,
    );
    const keys = recurrences.flatMap((r) => expandPlan(r, date, date)).map((o) => o.occurrenceKey);
    if (keys.length === 0) return { done: 0, planned: 0 };
    const logs = await db.medicationLogs.where('occurrenceKey').anyOf(keys).toArray();
    const done = logs.filter((l) => l.status === 'taken' || l.status === 'taken_late').length;
    const answered = new Set(logs.map((l) => l.occurrenceKey)).size;
    return { done, planned: keys.length, answered };
  }

  /** Sessão concluída hoje ⇒ esse treino, feito; senão a próxima da fila, se cair hoje. */
  private async training(date: LocalDate, timeZoneId: TimeZoneId): Promise<DaySummaryInput['training']> {
    const { db } = this;
    const completed = await db.workoutSessions.where('status').equals('completed').toArray();
    const today = completed
      .filter((s) => s.endedAtUtc !== undefined && utcToLocalDate(s.endedAtUtc, timeZoneId) === date)
      .sort((a, b) => Date.parse(b.endedAtUtc ?? '') - Date.parse(a.endedAtUtc ?? ''))[0];
    if (today) return { label: today.dayLabelSnapshot, done: true };

    const next = await this.trainingRepo.nextOccurrence(date);
    return next?.localDate === date ? { label: next.dayLabel, done: false } : null;
  }
}
