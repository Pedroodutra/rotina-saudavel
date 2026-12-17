import type { DailyActivityLevel, FormulaSex } from './energy';
import type { ValidationResult } from './types';

/**
 * Cadastro inicial (H17): cinco medidas, uma tela por vez, cada uma com "Pular".
 * Nada é gravado antes do consentimento do Balanço (dados de saúde, LGPD).
 */
export const SETUP_STEPS = ['height', 'birthYear', 'weight', 'sex', 'activity'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number] | 'consent';

export interface MeasuresDraft {
  heightCm?: number;
  birthYear?: number;
  weightGrams?: number;
  sex?: FormulaSex;
  activityLevel?: DailyActivityLevel;
}

/** Estado gravado no perfil. Ausente = usuário antigo (vê o cartão em Hoje). */
export type SetupStatus = 'pending' | 'done' | 'skipped';

/** Valida só o campo do passo (mesmos limites do Balanço). Campo vazio = pulado, é válido. */
export function validateSetupStep(_step: (typeof SETUP_STEPS)[number], _draft: MeasuresDraft, _currentYear: number): ValidationResult {
  // SCAFFOLD: substituir em T-307
  throw new Error('não implementado');
}

/**
 * Cartão "Complete suas medidas para ligar o Balanço" em Hoje: só para quem
 * não está no fluxo novo, com o Balanço desligado e sem ter dispensado o cartão.
 */
export function needsMeasuresCard(_input: {
  setupStatus: SetupStatus | undefined;
  energyEnabled: boolean;
  cardDismissed: boolean;
}): boolean {
  // SCAFFOLD: substituir em T-307
  throw new Error('não implementado');
}
