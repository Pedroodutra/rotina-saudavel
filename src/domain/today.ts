import type { IsoUtc, LocalDate, Occurrence } from './types';
import { describeOccurrenceResponse, type MedicationLog, type MedicationPlan, type OccurrenceResponse } from './medication';
import { utcToLocalDate } from './time';
import type { WaterLog } from './water';
import type { TrainingOccurrence } from './training/types';

/**
 * Projeção da tela Hoje (H6): junta ocorrências planejadas e fatos
 * registrados numa linha do tempo ordenada por horário. Não grava nada.
 */
export type TimelineItem =
  | { kind: 'water_reminder'; occurrence: Occurrence; logged: boolean }
  | { kind: 'medication'; occurrence: Occurrence; plan: MedicationPlan; response: OccurrenceResponse }
  | { kind: 'training'; occurrence: TrainingOccurrence };

export interface TodayInput {
  date: LocalDate;
  nowUtc: IsoUtc;
  waterOccurrences: readonly Occurrence[];
  waterLogs: readonly WaterLog[];
  medicationOccurrences: ReadonlyArray<{ occurrence: Occurrence; plan: MedicationPlan }>;
  medicationLogs: readonly MedicationLog[];
  nextTraining: TrainingOccurrence | null;
}

export interface TodayView {
  items: TimelineItem[];
  waterTotalMl: number;
  waterGoalMl?: number;
}

/**
 * Itens com horário ficam ordenados por `scheduledAtUtc` (ordem estável em empate).
 * O próximo treino não tem horário: entra uma vez, ao fim da lista.
 * O total de água soma só registros cujo dia local (no fuso do registro) é `date`.
 */
export function buildTodayView(input: TodayInput, waterGoalMl?: number): TodayView {
  const loggedWaterKeys = new Set(
    input.waterLogs.flatMap((log) => (log.occurrenceKey === undefined ? [] : [log.occurrenceKey])),
  );
  const medicationLogByKey = new Map(input.medicationLogs.map((log) => [log.occurrenceKey, log]));

  const timed: Array<Extract<TimelineItem, { occurrence: Occurrence }>> = [
    ...input.waterOccurrences.map((occurrence) => ({
      kind: 'water_reminder' as const,
      occurrence,
      logged: loggedWaterKeys.has(occurrence.occurrenceKey),
    })),
    ...input.medicationOccurrences.map(({ occurrence, plan }) => ({
      kind: 'medication' as const,
      occurrence,
      plan,
      response: describeOccurrenceResponse(
        occurrence,
        medicationLogByKey.get(occurrence.occurrenceKey),
        input.nowUtc,
      ),
    })),
  ];
  timed.sort((a, b) => Date.parse(a.occurrence.scheduledAtUtc) - Date.parse(b.occurrence.scheduledAtUtc));

  const items: TimelineItem[] = [...timed];
  if (input.nextTraining) items.push({ kind: 'training', occurrence: input.nextTraining });

  const waterTotalMl = input.waterLogs.reduce(
    (total, log) => (utcToLocalDate(log.occurredAtUtc, log.timeZoneId) === input.date ? total + log.amountMl : total),
    0,
  );

  return waterGoalMl === undefined ? { items, waterTotalMl } : { items, waterTotalMl, waterGoalMl };
}
