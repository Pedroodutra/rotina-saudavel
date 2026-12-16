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
