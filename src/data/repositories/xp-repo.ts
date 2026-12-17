import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate, Weekday } from '../../domain/types';
import { deviceTimeZone, localDateWeekday, utcToLocalDate } from '../../domain/time';
import { weeklyFocusSummary } from '../../domain/focus';
import { weekDates } from '../../domain/week';
import {
  buildAward,
  buildReversal,
  levelProgress,
  totalXp,
  weeklyAdherencePercent,
  type LevelProgress,
  type XpEntry,
  type XpModule,
} from '../../domain/xp';

export interface XpSummary {
  level: LevelProgress;
  /** % de planos cumpridos na semana de `today`; `null` se nada foi planejado. */
  weeklyAdherencePercent: number | null;
}

/**
 * Livro-razão de XP (H13). Os métodos abrem transação própria em `xpLedger`;
 * chamados dentro de outra transação que já inclui `xpLedger` (treino, foco),
 * o Dexie os junta à transação de fora — tudo ou nada.
 */
export class XpRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Grava o award se a `rewardKey` ainda não tem um; devolve `null` se já tinha. */
  async award(
    entry: Omit<XpEntry, 'id' | 'entryType' | 'awardKey' | 'reversesId' | 'createdAtUtc'>,
    nowUtc: IsoUtc,
  ): Promise<XpEntry | null> {
    const { db } = this;
    return db.transaction('rw', db.xpLedger, async () => {
      const existing = await db.xpLedger.where('awardKey').equals(entry.rewardKey).toArray();
      const award = buildAward({ ...entry, id: crypto.randomUUID(), createdAtUtc: nowUtc }, existing);
      if (!award) return null;
      await db.xpLedger.add(award);
      return award;
    });
  }

  /** Estorna o award da `rewardKey` (se houver e ainda não estornado). */
  async reverse(rewardKey: string, nowUtc: IsoUtc): Promise<XpEntry | null> {
    const { db } = this;
    return db.transaction('rw', db.xpLedger, async () => {
      const award = await db.xpLedger.where('awardKey').equals(rewardKey).first();
      if (!award) return null;
      const existing = await db.xpLedger.where('reversesId').equals(award.id).toArray();
      const reversal = buildReversal(award, crypto.randomUUID(), nowUtc, existing);
      if (!reversal) return null;
      await db.xpLedger.add(reversal);
      return reversal;
    });
  }

  /** XP líquido (awards + estornos) de uma atividade num dia: base do teto do Foco. */
  async netFor(module: XpModule, activityRefId: string, localDate: LocalDate): Promise<number> {
    const entries = await this.db.xpLedger
      .where('[module+activityRefId+localDate]')
      .equals([module, activityRefId, localDate])
      .toArray();
    return totalXp(entries);
  }

  async summary(today: LocalDate): Promise<XpSummary> {
    const { db } = this;
    return db.transaction(
      'r',
      [db.xpLedger, db.profile, db.trainingPlans, db.workoutSessions, db.focusPlans, db.focusSessions],
      async () => {
        const level = levelProgress(totalXp(await db.xpLedger.toArray()));

        // D16 — treino: dias permitidos do plano ativo na semana × sessões concluídas na semana.
        const week = weekDates(today);
        const inWeek = new Set(week);
        const timeZoneId = (await db.profile.get('singleton'))?.timeZoneId ?? deviceTimeZone();
        const plan = await db.trainingPlans.filter((p) => p.isActive).first();
        const plannedTrainings = plan
          ? week.filter((d) => plan.allowedWeekdays.includes(localDateWeekday(d) as Weekday)).length
          : 0;
        const completedTrainings = plan
          ? (await db.workoutSessions.where('status').equals('completed').toArray()).filter(
              (s) => s.planId === plan.id && inWeek.has(utcToLocalDate(s.endedAtUtc ?? s.startedAtUtc, timeZoneId)),
            ).length
          : 0;

        // D16 — foco: cada plano (não arquivado) com meta semanal conta 1.
        const focusPlans = (await db.focusPlans.toArray()).filter(
          (p) => p.archivedAt === undefined && p.weeklyTargetSeconds !== undefined,
        );
        const [first, last] = [week[0], week[week.length - 1]];
        const focusSessions =
          focusPlans.length > 0 && first && last
            ? await db.focusSessions.where('localDate').between(first, last, true, true).toArray()
            : [];
        const focusGoals = weeklyFocusSummary(focusPlans, focusSessions, today).map((s) => ({
          weeklyTargetSeconds: s.weeklyTargetSeconds ?? 0,
          validSeconds: s.validSeconds,
        }));

        return {
          level,
          weeklyAdherencePercent: weeklyAdherencePercent({ plannedTrainings, completedTrainings, focusGoals }),
        };
      },
    );
  }
}
