import { describe, expect, it } from 'vitest';
import type { DailyActivityLevel, FormulaSex } from './energy';
import { SETUP_STEPS, needsMeasuresCard, validateSetupStep, type MeasuresDraft } from './setup';

/**
 * T-307 (H17): validação por passo do cadastro inicial, com os mesmos limites da
 * tela de Balanço (altura 50–260 cm; ano 1900–ano atual, 4 dígitos; peso 20–400 kg
 * em gramas inteiros; sexo e atividade da lista). Campo vazio = passo pulado = válido.
 */

const ANO = 2026;

function ok(step: (typeof SETUP_STEPS)[number], draft: MeasuresDraft): boolean {
  return validateSetupStep(step, draft, ANO).ok;
}

function erros(step: (typeof SETUP_STEPS)[number], draft: MeasuresDraft): string[] {
  const r = validateSetupStep(step, draft, ANO);
  return r.ok ? [] : r.errors;
}

describe('SETUP_STEPS', () => {
  it('as cinco medidas vêm na ordem da spec: altura, ano, peso, sexo, atividade', () => {
    expect(SETUP_STEPS).toEqual(['height', 'birthYear', 'weight', 'sex', 'activity']);
  });
});

describe('validateSetupStep: campo vazio = pulado', () => {
  for (const step of SETUP_STEPS) {
    it(`passo ${step} sem valor é válido`, () => {
      expect(ok(step, {})).toBe(true);
    });
  }
});

describe('validateSetupStep: altura', () => {
  it('170 cm é válida', () => {
    expect(ok('height', { heightCm: 170 })).toBe(true);
  });

  it('os limites 50 e 260 cm são válidos', () => {
    expect(ok('height', { heightCm: 50 })).toBe(true);
    expect(ok('height', { heightCm: 260 })).toBe(true);
  });

  it('49 cm e 261 cm são inválidas, com mensagem', () => {
    expect(erros('height', { heightCm: 49 }).length).toBeGreaterThan(0);
    expect(erros('height', { heightCm: 261 }).length).toBeGreaterThan(0);
  });

  it('NaN é inválido', () => {
    expect(ok('height', { heightCm: Number.NaN })).toBe(false);
  });
});

describe('validateSetupStep: ano de nascimento', () => {
  it('1990 é válido', () => {
    expect(ok('birthYear', { birthYear: 1990 })).toBe(true);
  });

  it('1900 e o ano atual são válidos', () => {
    expect(ok('birthYear', { birthYear: 1900 })).toBe(true);
    expect(ok('birthYear', { birthYear: ANO })).toBe(true);
  });

  it('1899 é inválido', () => {
    expect(ok('birthYear', { birthYear: 1899 })).toBe(false);
  });

  it('ano no futuro (ano atual + 1) é inválido', () => {
    expect(ok('birthYear', { birthYear: ANO + 1 })).toBe(false);
  });

  it('ano não inteiro é inválido', () => {
    expect(ok('birthYear', { birthYear: 1990.5 })).toBe(false);
  });
});

describe('validateSetupStep: peso', () => {
  it('72,5 kg (72.500 g) é válido', () => {
    expect(ok('weight', { weightGrams: 72_500 })).toBe(true);
  });

  it('os limites 20 kg e 400 kg são válidos', () => {
    expect(ok('weight', { weightGrams: 20_000 })).toBe(true);
    expect(ok('weight', { weightGrams: 400_000 })).toBe(true);
  });

  it('abaixo de 20 kg e acima de 400 kg é inválido', () => {
    expect(ok('weight', { weightGrams: 19_999 })).toBe(false);
    expect(ok('weight', { weightGrams: 400_001 })).toBe(false);
  });

  it('gramas não inteiros são inválidos', () => {
    expect(ok('weight', { weightGrams: 72_500.5 })).toBe(false);
  });
});

describe('validateSetupStep: sexo e atividade', () => {
  it('male e female são válidos', () => {
    expect(ok('sex', { sex: 'male' })).toBe(true);
    expect(ok('sex', { sex: 'female' })).toBe(true);
  });

  it('sexo fora da lista é inválido', () => {
    expect(ok('sex', { sex: 'outro' as unknown as FormulaSex })).toBe(false);
  });

  it('os três níveis de atividade são válidos', () => {
    for (const activityLevel of ['mostly_sitting', 'standing_walking', 'physical_work'] as const) {
      expect(ok('activity', { activityLevel }), activityLevel).toBe(true);
    }
  });

  it('nível de atividade fora da lista é inválido', () => {
    expect(ok('activity', { activityLevel: 'atleta' as unknown as DailyActivityLevel })).toBe(false);
  });
});

describe('validateSetupStep: só o campo do passo', () => {
  it('no passo da altura, um ano inválido no rascunho não importa', () => {
    expect(ok('height', { heightCm: 170, birthYear: 1500 })).toBe(true);
  });

  it('no passo do peso, uma altura inválida no rascunho não importa', () => {
    expect(ok('weight', { weightGrams: 72_500, heightCm: 999 })).toBe(true);
  });
});

describe('needsMeasuresCard', () => {
  it('usuário antigo (sem setupStatus), Balanço desligado e cartão não dispensado ⇒ mostra o cartão', () => {
    expect(needsMeasuresCard({ setupStatus: undefined, energyEnabled: false, cardDismissed: false })).toBe(true);
  });

  it('com o Balanço já ligado ⇒ não mostra', () => {
    expect(needsMeasuresCard({ setupStatus: undefined, energyEnabled: true, cardDismissed: false })).toBe(false);
  });

  it('com o cartão dispensado ⇒ não mostra', () => {
    expect(needsMeasuresCard({ setupStatus: undefined, energyEnabled: false, cardDismissed: true })).toBe(false);
  });

  it('instalação nova com o fluxo pendente ⇒ não mostra (o fluxo aparece no lugar)', () => {
    expect(needsMeasuresCard({ setupStatus: 'pending', energyEnabled: false, cardDismissed: false })).toBe(false);
  });

  it('instalação nova que concluiu o fluxo ⇒ não mostra', () => {
    expect(needsMeasuresCard({ setupStatus: 'done', energyEnabled: false, cardDismissed: false })).toBe(false);
  });
});
