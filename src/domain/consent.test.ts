import { describe, expect, it } from 'vitest';
import { hasActiveConsent, type ConsentRecord } from './consent';

const VERSAO = 'ciclo-consentimento@1';

function consentimento(extra: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: crypto.randomUUID(),
    scope: 'cycle',
    policyVersion: VERSAO,
    grantedAtUtc: '2026-12-16T10:00:00.000Z',
    ...extra,
  };
}

describe('hasActiveConsent', () => {
  it('consentimento não revogado na versão atual está ativo', () => {
    expect(hasActiveConsent([consentimento()], 'cycle', VERSAO)).toBe(true);
  });

  it('sem nenhum registro não há consentimento ativo', () => {
    expect(hasActiveConsent([], 'cycle', VERSAO)).toBe(false);
  });

  it('consentimento revogado não está ativo', () => {
    const revogado = consentimento({ revokedAtUtc: '2026-12-16T11:00:00.000Z' });

    expect(hasActiveConsent([revogado], 'cycle', VERSAO)).toBe(false);
  });

  it('consentimento de versão antiga do texto não está ativo', () => {
    const antigo = consentimento({ policyVersion: 'ciclo-consentimento@0' });

    expect(hasActiveConsent([antigo], 'cycle', VERSAO)).toBe(false);
  });

  it('consentimento de outro escopo não vale para o ciclo', () => {
    expect(hasActiveConsent([consentimento({ scope: 'energy' })], 'cycle', VERSAO)).toBe(false);
  });

  it('um consentimento novo vale mesmo havendo um antigo revogado', () => {
    const antigo = consentimento({ revokedAtUtc: '2026-12-01T00:00:00.000Z' });
    const novo = consentimento({ grantedAtUtc: '2026-12-16T12:00:00.000Z' });

    expect(hasActiveConsent([antigo, novo], 'cycle', VERSAO)).toBe(true);
  });
});
