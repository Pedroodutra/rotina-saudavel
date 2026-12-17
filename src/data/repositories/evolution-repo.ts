import {
  consistencyWeeks,
  isStrengthSet,
  strengthMarks,
  weightSeries,
  type ConsistencyWeek,
  type StrengthMark,
  type WeightPoint,
} from '../../domain/evolution';
import type { WeightCondition } from '../../domain/energy';
import { deviceTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import type { LocalDate, TimeZoneId } from '../../domain/types';
import type { RotinaDB } from '../db';
import type { EnergyRepository } from './energy-repo';

const PROFILE_ID = 'singleton';
/** Folga para cobrir qualquer fuso ao converter datas locais em instantes UTC. */
const MAX_TZ_OFFSET_MS = 14 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sessões cujas séries contam na Força: descartadas e puladas ficam de fora. */
const STRENGTH_SESSION_STATUSES: ReadonlySet<WorkoutSession['status']> = new Set(['completed', 'in_progress']);

/** Evolução (H25): só leitura. O Peso só existe com o Balanço ligado (peso é dado do Balanço). */
export class EvolutionRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly energy: EnergyRepository,
  ) {}

  /** Exercícios com pelo menos uma série de carga × reps, por nome. */
  async strengthExercises(): Promise<Array<{ exerciseId: string; name: string }>> {
    const sets = await this.countedSets(await this.db.setLogs.toArray());
    const snapshotById = new Map<string, string>();
    for (const set of sets) if (isStrengthSet(set)) snapshotById.set(set.exerciseId, set.exerciseNameSnapshot);

    const definitions = await this.db.exercises.bulkGet([...snapshotById.keys()]);
    return [...snapshotById.entries()]
      .map(([exerciseId, snapshot], i) => ({ exerciseId, name: definitions[i]?.name ?? snapshot }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async strength(exerciseId: string): Promise<StrengthMark[]> {
    const sets = await this.countedSets(await this.db.setLogs.where('exerciseId').equals(exerciseId).toArray());
    return strengthMarks(sets, exerciseId, await this.timeZone());
  }

  /** `undefined` quando o Balanço está desligado. */
  async weight(): Promise<Partial<Record<WeightCondition | 'unknown', WeightPoint[]>> | undefined> {
    if (!(await this.energy.isEnabled())) return undefined;
    return weightSeries(await this.energy.listWeights());
  }

  async consistency(from: LocalDate, to: LocalDate): Promise<ConsistencyWeek[]> {
    if (!isLocalDate(from) || !isLocalDate(to)) {
      throw new Error(`Datas inválidas: "${from}" e "${to}" (use AAAA-MM-DD).`);
    }
    const timeZoneId = await this.timeZone();
    const local = (utc: string): LocalDate => utcToLocalDate(utc, timeZoneId);

    const completedWorkoutDates = (await this.db.workoutSessions.where('status').equals('completed').toArray())
      .flatMap((s) => (s.endedAtUtc === undefined ? [] : [local(s.endedAtUtc)]));

    const fromUtc = new Date(Date.parse(`${from}T00:00:00.000Z`) - MAX_TZ_OFFSET_MS).toISOString();
    const toUtc = new Date(Date.parse(`${to}T00:00:00.000Z`) + DAY_MS + MAX_TZ_OFFSET_MS).toISOString();
    const waterTotalsByDate: Record<LocalDate, number> = {};
    for (const log of await this.db.waterLogs.where('occurredAtUtc').between(fromUtc, toUtc, true, false).toArray()) {
      const date = local(log.occurredAtUtc);
      waterTotalsByDate[date] = (waterTotalsByDate[date] ?? 0) + log.amountMl;
    }

    return consistencyWeeks({ completedWorkoutDates, waterTotalsByDate, from, to });
  }

  // ---- internos -----------------------------------------------------------------

  /** Só as séries de sessões concluídas ou em andamento. */
  private async countedSets(sets: readonly SetLog[]): Promise<SetLog[]> {
    const sessionIds = [...new Set(sets.map((s) => s.sessionId))];
    const sessions = await this.db.workoutSessions.bulkGet(sessionIds);
    const counted = new Set(
      sessions.flatMap((s) => (s !== undefined && STRENGTH_SESSION_STATUSES.has(s.status) ? [s.id] : [])),
    );
    return sets.filter((s) => counted.has(s.sessionId));
  }

  private async timeZone(): Promise<TimeZoneId> {
    return (await this.db.profile.get(PROFILE_ID))?.timeZoneId ?? deviceTimeZone();
  }
}
