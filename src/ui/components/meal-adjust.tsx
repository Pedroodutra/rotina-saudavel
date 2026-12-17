import type { ScreenProps } from '../tabs';

interface MealAdjustProps extends ScreenProps {
  /** Sessão de treino em andamento ("Deixar para depois" = fim deste treino). */
  sessionId: string;
}

/**
 * Durante o treino (H23): refeições do horário com "Deixar para depois" (fim do
 * treino, +30, +60 min) e "Juntar com a próxima".
 */
export function MealAdjust(_props: MealAdjustProps) {
  // SCAFFOLD: substituir em T-321
  return <p class="muted">Em construção.</p>;
}
