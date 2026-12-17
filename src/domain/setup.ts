import {
  ACTIVITY_FACTORS,
  BIRTH_YEAR_MIN,
  HEIGHT_CM_MAX,
  HEIGHT_CM_MIN,
  type DailyActivityLevel,
  type FormulaSex,
} from './energy';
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

/** Limites do peso no cadastro (os mesmos do registro de peso na tela de Balanço). */
export const SETUP_WEIGHT_GRAMS_MIN = 20_000;
export const SETUP_WEIGHT_GRAMS_MAX = 400_000;

const FORMULA_SEXES: readonly FormulaSex[] = ['male', 'female'];

function result(error: string | undefined): ValidationResult {
  return error === undefined ? { ok: true } : { ok: false, errors: [error] };
}

/** Valida só o campo do passo (mesmos limites do Balanço). Campo vazio = pulado, é válido. */
export function validateSetupStep(step: (typeof SETUP_STEPS)[number], draft: MeasuresDraft, currentYear: number): ValidationResult {
  switch (step) {
    case 'height': {
      const h = draft.heightCm;
      if (h === undefined) return result(undefined);
      const valid = Number.isFinite(h) && h >= HEIGHT_CM_MIN && h <= HEIGHT_CM_MAX;
      return result(valid ? undefined : `Informe a altura em cm, entre ${HEIGHT_CM_MIN} e ${HEIGHT_CM_MAX}.`);
    }
    case 'birthYear': {
      const y = draft.birthYear;
      if (y === undefined) return result(undefined);
      const valid = Number.isInteger(y) && y >= BIRTH_YEAR_MIN && y <= currentYear;
      return result(valid ? undefined : `Ano de nascimento com 4 dígitos, entre ${BIRTH_YEAR_MIN} e ${currentYear}.`);
    }
    case 'weight': {
      const g = draft.weightGrams;
      if (g === undefined) return result(undefined);
      const valid = Number.isInteger(g) && g >= SETUP_WEIGHT_GRAMS_MIN && g <= SETUP_WEIGHT_GRAMS_MAX;
      return result(
        valid
          ? undefined
          : `Informe o peso em kg, entre ${SETUP_WEIGHT_GRAMS_MIN / 1000} e ${SETUP_WEIGHT_GRAMS_MAX / 1000} (ex.: 72,5).`,
      );
    }
    case 'sex': {
      const sex = draft.sex;
      if (sex === undefined) return result(undefined);
      return result(FORMULA_SEXES.includes(sex) ? undefined : 'Escolha uma das opções de sexo da fórmula.');
    }
    case 'activity': {
      const level = draft.activityLevel;
      if (level === undefined) return result(undefined);
      return result(Object.hasOwn(ACTIVITY_FACTORS, level) ? undefined : 'Escolha um dos níveis de atividade.');
    }
  }
}

/** Valida as cinco medidas do rascunho; junta os erros de todos os passos. */
export function validateMeasuresDraft(draft: MeasuresDraft, currentYear: number): ValidationResult {
  const errors = SETUP_STEPS.flatMap((step) => {
    const r = validateSetupStep(step, draft, currentYear);
    return r.ok ? [] : r.errors;
  });
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * Cartão "Complete suas medidas para ligar o Balanço" em Hoje: só para quem
 * não está no fluxo novo, com o Balanço desligado e sem ter dispensado o cartão.
 */
export function needsMeasuresCard(input: {
  setupStatus: SetupStatus | undefined;
  energyEnabled: boolean;
  cardDismissed: boolean;
}): boolean {
  return input.setupStatus === undefined && !input.energyEnabled && !input.cardDismissed;
}
