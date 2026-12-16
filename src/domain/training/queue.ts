import type { LocalDate } from '../types';
import type { TrainingOccurrence, TrainingOutcome, TrainingPlan, TrainingQueueState } from './types';

/**
 * Fila circular de treinos (plano v2.3, 4.2 "Agenda de treinos"):
 * - só a próxima sessão do ponteiro existe como ocorrência;
 * - sem registro ⇒ continua pendente e é reprojetada para o próximo dia
 *   permitido (>= hoje), mantendo a mesma `occurrenceKey`;
 * - concluir ou pular ⇒ avança exatamente uma vez.
 */
export function nextTrainingOccurrence(
  _plan: TrainingPlan,
  _state: TrainingQueueState,
  _today: LocalDate,
): TrainingOccurrence | null {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/**
 * Fecha a ocorrência atual e devolve o novo estado. Idempotente: se
 * `occurrenceKey` não for a atual (ex.: duplo toque), devolve o estado sem avançar.
 */
export function closeTrainingOccurrence(
  _plan: TrainingPlan,
  _state: TrainingQueueState,
  _occurrenceKey: string,
  _outcome: TrainingOutcome,
): TrainingQueueState {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/** Estado inicial da fila de um plano novo (aponta para o primeiro dia). */
export function initialQueueState(_plan: TrainingPlan): TrainingQueueState {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}
