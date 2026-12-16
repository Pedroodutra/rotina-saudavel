import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate } from '../../domain/types';
import type {
  ExerciseDefinition,
  RestTimer,
  SetLog,
  TrainingOccurrence,
  TrainingOutcome,
  TrainingPlan,
  WorkoutSession,
} from '../../domain/training/types';

export class TrainingRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Insere o catálogo inicial (src/data/seed/exercises.ts) se a tabela estiver vazia. */
  async ensureCatalog(): Promise<void> {
    void this.db;
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async listExercises(): Promise<ExerciseDefinition[]> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async saveExercise(_exercise: ExerciseDefinition): Promise<void> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async getActivePlan(): Promise<TrainingPlan | undefined> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  /** Salva o plano (edição incrementa `revision`) e cria o estado da fila se for novo. */
  async savePlan(_plan: TrainingPlan): Promise<void> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async nextOccurrence(_today: LocalDate): Promise<TrainingOccurrence | null> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async startSession(_occurrence: TrainingOccurrence, _nowUtc: IsoUtc): Promise<WorkoutSession> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async addSet(_set: Omit<SetLog, 'id'>): Promise<SetLog> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  /**
   * Conclui ou pula: fecha a sessão e avança a fila numa única transação.
   * Repetir com a mesma `occurrenceKey` não avança de novo.
   */
  async closeOccurrence(_occurrenceKey: string, _outcome: TrainingOutcome, _nowUtc: IsoUtc): Promise<void> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async historyFor(_exerciseId: string, _limit: number): Promise<SetLog[]> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async startRestTimer(_sessionId: string, _timer: RestTimer): Promise<void> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }

  async getRunningRestTimer(): Promise<RestTimer | undefined> {
    // SCAFFOLD: substituir em T-008
    throw new Error('não implementado');
  }
}
