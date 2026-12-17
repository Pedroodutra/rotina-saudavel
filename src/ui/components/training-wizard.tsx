import type { TrainingPlan } from '../../domain/training/types';
import type { ScreenProps } from '../tabs';

interface TrainingWizardProps extends ScreenProps {
  onCreated: (plan: TrainingPlan) => void;
  /** Sair do assistente para a montagem manual ("Montar divisão"), que continua existindo. */
  onManual?: () => void;
}

/**
 * Assistente (H18): vezes por semana e dias → divisão (A…ABCDE) → grupamentos
 * de cada treino → exercícios desses grupos (busca, filtro de equipamento,
 * "Sugerir") → resumo e "Criar treino". Padrões com "padrão, ajuste como quiser".
 */
export function TrainingWizard(_props: TrainingWizardProps) {
  // SCAFFOLD: substituir em T-311
  return <p class="muted">Em construção.</p>;
}
