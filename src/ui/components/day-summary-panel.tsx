import type { DaySummaryTarget } from '../../domain/day-summary';
import type { ScreenProps } from '../tabs';

interface DaySummaryPanelProps extends ScreenProps {
  /** Tocar num item leva à tela dele. */
  onOpen: (target: DaySummaryTarget) => void;
}

/** Painel "Hoje" (H23): pendente e feito, e o contador de dias seguidos se ligado. */
export function DaySummaryPanel(_props: DaySummaryPanelProps) {
  // SCAFFOLD: substituir em T-321
  return <p class="muted">Em construção.</p>;
}
