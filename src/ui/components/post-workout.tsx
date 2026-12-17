import type { WeightCondition } from '../../domain/energy';

interface PostWorkoutProps {
  /** Mostrar a pergunta de pesagem (`shouldAskWeighIn`). */
  askWeighIn: boolean;
  onWater: (amountMl: number) => void;
  onWeighIn: (weightGrams: number, condition: WeightCondition) => void;
  onDone: () => void;
}

/**
 * Fim do treino (H24): água no treino (250/500/750 ml, 1 L, campo livre) e
 * "Você se pesou hoje?" com a condição. Cada pergunta tem "Pular". Região, não diálogo.
 */
export function PostWorkout(_props: PostWorkoutProps) {
  // SCAFFOLD: substituir em T-316
  return <p class="muted">Em construção.</p>;
}
