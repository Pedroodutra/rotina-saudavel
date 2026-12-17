import type { MuscleGroup } from '../../domain/training/muscle-groups';
import type { ExerciseDefinition } from '../../domain/training/types';

interface ExercisePickerProps {
  catalog: readonly ExerciseDefinition[];
  /** Só estes grupos aparecem (vazio = todos). */
  groups: readonly MuscleGroup[];
  selectedIds: readonly string[];
  onToggle: (exercise: ExerciseDefinition) => void;
  /** Rótulo acessível da lista; não use "Exercícios" puro (já existe na tela Treino). */
  label: string;
}

/** Lista separada por grupo, com busca e filtro de equipamento (H18 passo 4, H19). */
export function ExercisePicker(_props: ExercisePickerProps) {
  // SCAFFOLD: substituir em T-311
  return <p class="muted">Em construção.</p>;
}
