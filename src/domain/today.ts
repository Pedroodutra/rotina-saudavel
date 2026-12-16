import type { IsoUtc, LocalDate, Occurrence } from './types';
import type { MedicationLog, MedicationPlan, OccurrenceResponse } from './medication';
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

export function buildTodayView(_input: TodayInput, _waterGoalMl?: number): TodayView {
  // SCAFFOLD: substituir em T-003
  throw new Error('não implementado');
}
