import { CYCLE_CONSENT_VERSION } from './cycle';
import { ENERGY_CONSENT_VERSION } from './energy';
import type { IsoUtc } from './types';

/**
 * Consentimentos separados (seção 11.2 do plano): cada módulo sensível opcional
 * grava o seu, com data e versão do texto. Revogar não apaga o registro.
 */
export type ConsentScope = 'cycle' | 'energy';

export interface ConsentRecord {
  id: string;
  scope: ConsentScope;
  policyVersion: string;
  grantedAtUtc: IsoUtc;
  revokedAtUtc?: IsoUtc;
}

/** Existe consentimento não revogado para o escopo, na versão atual do texto? */
export function hasActiveConsent(records: readonly ConsentRecord[], scope: ConsentScope, policyVersion: string): boolean {
  return records.some((r) => r.scope === scope && r.policyVersion === policyVersion && r.revokedAtUtc === undefined);
}

/** Texto que a pessoa aceita, amarrado à versão gravada no consentimento. */
export interface ConsentText {
  readonly policyVersion: string;
  readonly text: string;
}

/**
 * Textos de consentimento dos módulos opcionais (H12, H15). O registro guarda só a
 * versão; o texto aceito é este. Mudou o texto? Suba a versão do módulo
 * (CYCLE_CONSENT_VERSION / ENERGY_CONSENT_VERSION) e o literal de `consent.texts.test.ts`.
 */
export const CONSENT_TEXTS: Readonly<Record<ConsentScope, ConsentText>> = Object.freeze({
  cycle: Object.freeze({
    policyVersion: CYCLE_CONSENT_VERSION,
    text: 'O Ciclo guarda, cifrados neste aparelho, o início do sangramento, os sintomas escolhidos, a energia (1 a 5) e observações livres. Ele só descreve o que você registrar: não prevê ovulação nem fase, não muda o treino e não recomenda nada. Você pode desligar quando quiser, e excluir os dados em "Excluir dados".',
  }),
  energy: Object.freeze({
    policyVersion: ENERGY_CONSENT_VERSION,
    text: 'O Balanço usa peso, altura, ano de nascimento e sexo usado na fórmula, cifrados neste aparelho, junto com as refeições e os treinos registrados, para calcular uma estimativa do gasto e do balanço do dia. A estimativa tem margem de erro: o app não prevê perda de peso e não recomenda déficit, meta ou piso calórico. Você pode desligar quando quiser, e excluir os dados em "Excluir dados".',
  }),
});
