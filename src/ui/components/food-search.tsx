import type { CatalogFood } from '../../domain/food-catalog';
import type { ScreenProps } from '../tabs';

interface FoodSearchProps extends ScreenProps {
  /** Alimento escolhido na lista. */
  onPick: (food: CatalogFood) => void;
  /** "Não achei o alimento": abre o cadastro de alimento próprio (opção secundária). */
  onNotFound: () => void;
}

/**
 * Busca no catálogo TACO (H16): carrega o asset sob demanda ao montar, ignora
 * acento e maiúscula, recentes primeiro. Mostra "Fonte: TACO/NEPA-UNICAMP".
 */
export function FoodSearch(_props: FoodSearchProps) {
  // SCAFFOLD: substituir em T-306
  return <p class="muted">Em construção.</p>;
}
