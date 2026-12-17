import type { IsoUtc, LocalDate, Weekday } from '../types';
import type { EquipmentKind, MuscleGroup } from './muscle-groups';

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
  /**
   * Corte 3 (H18/H19): grupamento normalizado. Ausente nos registros antigos;
   * use `muscleGroupOf` (training/muscle-groups.ts), que mapeia `primaryGroup` legado.
   */
  muscleGroup?: MuscleGroup;
  /** Corte 3 (H19): tipo de equipamento para o filtro. Ausente = use `equipmentKindOf`. */
  equipmentKind?: EquipmentKind;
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
  /** Corte 3 (H20): descanso planejado depois desta série, em segundos. */
  restPlannedSeconds?: number;
  /** Corte 3 (H20): descanso efetivamente feito (pausas descontadas), em segundos. */
  restActualSeconds?: number;
  /** Corte 3 (H20): soma dos acréscimos "+30 s". */
  restAddedSeconds?: number;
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
  /** Corte 3 (H20): descanso escolhido na 1ª série; vira o padrão da sessão. */
  sessionRestSeconds?: number;
}

/**
 * Corte 3 (H20): exercício que ficou faltando e foi passado para outro treino do
 * MESMO ciclo. Nunca volta para o treino de origem e não atravessa ciclos: ao
 * começar um ciclo novo os pendentes deixam de aparecer, mas o registro fica.
 */
export interface TrainingCarryover {
  id: string;
  planId: string;
  /** `advanceCount` do primeiro treino do ciclo (identifica o ciclo). */
  cycleStartAdvance: number;
  fromSessionId: string;
  fromDayId: string;
  toDayId: string;
  exerciseId: string;
  /** Cópia da prescrição de origem (séries, reps, descanso). */
  planned: PlanExercise;
  status: 'pending' | 'done';
  createdAtUtc: IsoUtc;
  doneAtUtc?: IsoUtc;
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
