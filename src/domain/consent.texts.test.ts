import { describe, expect, it } from 'vitest';
import { CONSENT_TEXTS } from './consent';
import { CYCLE_CONSENT_VERSION } from './cycle';
import { ENERGY_CONSENT_VERSION } from './energy';

/**
 * Texto de consentimento amarrado à versão (H12, H15; seção 11.2 do plano).
 * O consentimento gravado guarda só a versão; o texto que a pessoa aceitou é o
 * desta tabela. Mudou o texto? Suba a versão (CYCLE_CONSENT_VERSION /
 * ENERGY_CONSENT_VERSION) e atualize o literal abaixo — nunca só um dos dois.
 */
describe('CONSENT_TEXTS (T-114)', () => {
  it('cada escopo usa a versão vigente do seu módulo', () => {
    expect(CONSENT_TEXTS.cycle.policyVersion).toBe(CYCLE_CONSENT_VERSION);
    expect(CONSENT_TEXTS.energy.policyVersion).toBe(ENERGY_CONSENT_VERSION);
  });

  // mudou o texto? suba a versão
  it('Ciclo v1: texto literal', () => {
    expect(CONSENT_TEXTS.cycle.policyVersion).toBe('ciclo-consentimento@1');
    expect(CONSENT_TEXTS.cycle.text).toBe(
      'O Ciclo guarda, cifrados neste aparelho, o início do sangramento, os sintomas escolhidos, a energia (1 a 5) e observações livres. Ele só descreve o que você registrar: não prevê ovulação nem fase, não muda o treino e não recomenda nada. Você pode desligar quando quiser, e excluir os dados em "Excluir dados".',
    );
  });

  // mudou o texto? suba a versão
  it('Balanço v1: texto literal', () => {
    expect(CONSENT_TEXTS.energy.policyVersion).toBe('balanco-consentimento@1');
    expect(CONSENT_TEXTS.energy.text).toBe(
      'O Balanço usa peso, altura, ano de nascimento e sexo usado na fórmula, cifrados neste aparelho, junto com as refeições e os treinos registrados, para calcular uma estimativa do gasto e do balanço do dia. A estimativa tem margem de erro: o app não prevê perda de peso e não recomenda déficit, meta ou piso calórico. Você pode desligar quando quiser, e excluir os dados em "Excluir dados".',
    );
  });

  it('a tabela é imutável', () => {
    expect(Object.isFrozen(CONSENT_TEXTS)).toBe(true);
    expect(Object.isFrozen(CONSENT_TEXTS.cycle)).toBe(true);
    expect(Object.isFrozen(CONSENT_TEXTS.energy)).toBe(true);
  });
});
