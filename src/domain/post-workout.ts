import type { LocalDate } from './types';

/** Fim do treino (H24): água bebida no treino e pesagem opcional. */

export const POST_WORKOUT_WATER_SHORTCUTS_ML = [250, 500, 750, 1000] as const;

/** Ajuste em Ajustes: perguntar sempre, uma vez por semana ou nunca. */
export type WeighInPrompt = 'every_workout' | 'weekly' | 'off';
export const DEFAULT_WEIGH_IN_PROMPT: WeighInPrompt = 'every_workout';

/**
 * Pergunta "Você se pesou hoje?" só com o Balanço ligado (o peso é dado do
 * Balanço, com consentimento). `weekly`: só se a última pesagem tem 7 dias ou mais.
 */
export function shouldAskWeighIn(_input: {
  prompt: WeighInPrompt;
  energyEnabled: boolean;
  lastWeighInDate: LocalDate | undefined;
  today: LocalDate;
}): boolean {
  // SCAFFOLD: substituir em T-315
  throw new Error('não implementado');
}
