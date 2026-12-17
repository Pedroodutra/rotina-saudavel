import type { ScreenProps } from '../tabs';

interface MealScheduleFormProps extends ScreenProps {
  /** Horário existente para editar; ausente = novo. */
  scheduleId?: string;
  onSaved: () => void;
  onCancel: () => void;
}

/**
 * Refeição com horário (H22): tipo/nome, horário e dias, itens planejados (do
 * catálogo ou de um modelo) e os 3 lembretes do Calendário (padrão 15, 5 e 0 min).
 */
export function MealScheduleForm(_props: MealScheduleFormProps) {
  // SCAFFOLD: substituir em T-320
  return <p class="muted">Em construção.</p>;
}
