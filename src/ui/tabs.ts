import type { DataLayer } from '../data';

/** Props comuns de toda tela: a camada de dados é injetada (facilita testar). */
export interface ScreenProps {
  data: DataLayer;
  /**
   * Muda quando o banco foi alterado por fora da tela (fila da notificação do dia):
   * quem recebe lê os dados de novo sem perder o que estiver sendo digitado.
   */
  refreshKey?: number | undefined;
}

export type TabId = 'today' | 'training' | 'health' | 'focus' | 'profile';

/**
 * Registro de abas do corte 2 (D12): 5 abas, com Saúde e Perfil como hubs segmentados.
 * Quem cada aba renderiza fica na casca (`app.tsx`), porque os hubs recebem o segmento
 * lembrado e Hoje recebe os atalhos para outras abas.
 */
export const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'today', label: 'Hoje' },
  { id: 'training', label: 'Treino' },
  { id: 'health', label: 'Saúde' },
  { id: 'focus', label: 'Foco' },
  { id: 'profile', label: 'Perfil' },
];
