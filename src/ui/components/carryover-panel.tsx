import type { PlanExercise, TrainingDay } from '../../domain/training/types';

interface CarryoverPanelProps {
  /** Exercícios que ficaram faltando, com o nome para exibir. */
  missing: ReadonlyArray<{ exercise: PlanExercise; name: string }>;
  /** Próximos treinos deste ciclo (nunca o mesmo, nunca o próximo ciclo). */
  targets: readonly TrainingDay[];
  onSave: (choices: ReadonlyArray<{ exercise: PlanExercise; toDayId: string }>) => void;
}

/**
 * "Você não fez: X, Y. Quer passar para outro treino deste ciclo?" (H20).
 * Região (não diálogo), depois de concluir; "não passar" é o padrão.
 */
export function CarryoverPanel(_props: CarryoverPanelProps) {
  // SCAFFOLD: substituir em T-314
  return <p class="muted">Em construção.</p>;
}
