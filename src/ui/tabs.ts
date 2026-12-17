import type { DataLayer } from '../data';

/** Props comuns de toda tela: a camada de dados é injetada (facilita testar). */
export interface ScreenProps {
  data: DataLayer;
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
