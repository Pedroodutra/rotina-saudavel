import type { CatalogFood, Portion } from '../../domain/food-catalog';

interface PortionPickerProps {
  food: CatalogFood;
  /** Peso da medida ajustado pela pessoa (de `foodPrefs`), por id de medida. */
  gramsOverride?: Readonly<Record<string, number>>;
  onConfirm: (portion: Portion) => void;
  /** "O meu ovo tem 60 g": grava o ajuste para aquele alimento. */
  onSaveMeasureGrams: (measureId: string, grams: number) => void;
  onCancel: () => void;
}

/**
 * Quantidade + unidade coerente (unidade, g ou ml, com medidas caseiras), cada
 * medida com "≈ N g (aproximado)", e kcal/macros da porção na hora.
 */
export function PortionPicker(_props: PortionPickerProps) {
  // SCAFFOLD: substituir em T-306
  return <p class="muted">Em construção.</p>;
}
