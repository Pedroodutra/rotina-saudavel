import { localDateToDayNumber } from './time';
import type { LocalDate } from './types';

/** Fim do treino (H24): água bebida no treino e pesagem opcional. */

export const POST_WORKOUT_WATER_SHORTCUTS_ML = [250, 500, 750, 1000] as const;

/** Ajuste em Ajustes: perguntar sempre, uma vez por semana ou nunca. */
export type WeighInPrompt = 'every_workout' | 'weekly' | 'off';
export const DEFAULT_WEIGH_IN_PROMPT: WeighInPrompt = 'every_workout';

/** "Uma vez por semana": pergunta de novo quando a última pesagem tem 7 dias ou mais. */
const WEEKLY_INTERVAL_DAYS = 7;

/**
 * Pergunta "Você se pesou hoje?" só com o Balanço ligado (o peso é dado do
 * Balanço, com consentimento). `weekly`: só se a última pesagem tem 7 dias ou mais.
 */
export function shouldAskWeighIn(input: {
  prompt: WeighInPrompt;
  energyEnabled: boolean;
  lastWeighInDate: LocalDate | undefined;
  today: LocalDate;
}): boolean {
  if (!input.energyEnabled) return false;
  switch (input.prompt) {
    case 'off':
      return false;
    case 'every_workout':
      return true;
    case 'weekly':
      return (
        input.lastWeighInDate === undefined ||
        localDateToDayNumber(input.today) - localDateToDayNumber(input.lastWeighInDate) >= WEEKLY_INTERVAL_DAYS
      );
  }
}
