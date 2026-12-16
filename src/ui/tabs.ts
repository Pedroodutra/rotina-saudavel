import type { ComponentType } from 'preact';
import type { DataLayer } from '../data';
import { TodayScreen } from './screens/today';
import { WaterScreen } from './screens/water';
import { MedicationsScreen } from './screens/medications';
import { TrainingScreen } from './screens/training';
import { SettingsScreen } from './screens/settings';

/** Props comuns de toda tela: a camada de dados é injetada (facilita testar). */
export interface ScreenProps {
  data: DataLayer;
}

export type TabId = 'today' | 'water' | 'medications' | 'training' | 'settings';

/** Registro de abas: cada tarefa de tela só edita o próprio arquivo em screens/. */
export const TABS: ReadonlyArray<{ id: TabId; label: string; Screen: ComponentType<ScreenProps> }> = [
  { id: 'today', label: 'Hoje', Screen: TodayScreen },
  { id: 'water', label: 'Água', Screen: WaterScreen },
  { id: 'medications', label: 'Remédios', Screen: MedicationsScreen },
  { id: 'training', label: 'Treino', Screen: TrainingScreen },
  { id: 'settings', label: 'Ajustes', Screen: SettingsScreen },
];
