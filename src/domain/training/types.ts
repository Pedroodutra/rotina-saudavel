import type { IsoUtc, LocalDate, Weekday } from '../types';

export type TrackingMode = 'weight_reps' | 'bodyweight_reps' | 'duration_seconds';

export interface ExerciseDefinition {
  id: string;
  name: string;
  instructions: string;
  primaryGroup: string;
  equipment: string;
  trackingMode: TrackingMode;
  /** Menor incremento de carga em gramas (só `weight_reps`). */
  loadIncrementGrams?: number;
  /** Segundos por repetição usados na estimativa de gasto (padrão 3). Opcional. */
  secondsPerRep?: number;
  /** true = veio do catálogo inicial; false = criado pela pessoa. */
  builtIn: boolean;
  archivedAt?: IsoUtc;
}

export interface PlanExercise {
  exerciseId: string;
  plannedSets: number;
  repMin?: number;
  repMax?: number;
  restSeconds?: number;
  targetRir?: number;
}

export interface TrainingDay {
  id: string;
  /** Ex.: "A", "B", "Superiores". */
  label: string;
  exercises: PlanExercise[];
}

/** Divisão livre (AB, ABC…) usada como fila circular. */
export interface TrainingPlan {
  id: string;
  name: string;
  revision: number;
  days: TrainingDay[];
  /** Dias da semana em que treino pode ser projetado. */
  allowedWeekdays: Weekday[];
  isActive: boolean;
}

/** Ponteiro da fila. `advanceCount` identifica a ocorrência atual. */
export interface TrainingQueueState {
  planId: string;
  nextDayIndex: number;
  advanceCount: number;
}

/** A única ocorrência de treino que existe: a próxima da fila. */
export interface TrainingOccurrence {
  planId: string;
  /** Estável enquanto não avança (reprojetar a data não muda a chave). */
  occurrenceKey: string;
  dayId: string;
  dayLabel: string;
  /** Próxima data permitida a partir de hoje. */
  localDate: LocalDate;
}

export type TrainingOutcome = 'completed' | 'skipped';

export interface SetLog {
  id: string;
  sessionId: string;
  exerciseId: string;
  exerciseNameSnapshot: string;
  trackingModeSnapshot: TrackingMode;
  setIndex: number;
  loadGrams?: number;
  reps?: number;
  durationSeconds?: number;
  rir?: number;
  isWarmup: boolean;
  loggedAtUtc: IsoUtc;
}

export interface WorkoutSession {
  id: string;
  planId: string;
  planRevisionSnapshot: number;
  dayId: string;
  dayLabelSnapshot: string;
  occurrenceKey: string;
  status: 'in_progress' | 'completed' | 'skipped' | 'discarded';
  startedAtUtc: IsoUtc;
  endedAtUtc?: IsoUtc;
}

export interface RestTimer {
  startedAtUtc: IsoUtc;
  endsAtUtc: IsoUtc;
}

export interface ProgressionSuggestion {
  exerciseId: string;
  currentLoadGrams: number;
  suggestedLoadGrams: number;
}
