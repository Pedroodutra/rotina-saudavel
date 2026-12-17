import type { EffectiveMeal } from './meal-schedule';
import type { LocalDate } from './types';

/**
 * Painel "Hoje" (H23): o que falta e o que já foi feito. Só descreve; nunca
 * cobra. A mesma linha alimenta a notificação ("Faltam: 750 ml de água · jantar · treino A").
 */

export type DaySummaryTarget = 'water' | 'nutrition' | 'medications' | 'training';

export interface DaySummaryItem {
  target: DaySummaryTarget;
  /** "Água 1.250/2.000 ml", "Refeições 2 de 4", "Treino A pendente", "Almoço · depois do treino". */
  label: string;
  done: boolean;
}

export interface DaySummaryInput {
  date: LocalDate;
  water: { totalMl: number; goalMl?: number };
  meals: readonly EffectiveMeal[];
  medications: { done: number; planned: number };
  training: { label: string; done: boolean } | null;
}

export interface DaySummary {
  items: DaySummaryItem[];
  /** "Faltam: 750 ml de água · jantar · treino A"; `undefined` quando nada falta. */
  pendingLine: string | undefined;
}

export function buildDaySummary(_input: DaySummaryInput): DaySummary {
  // SCAFFOLD: substituir em T-319
  throw new Error('não implementado');
}
