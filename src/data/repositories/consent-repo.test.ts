import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { ConsentRepository } from './consent-repo';

const VERSAO = 'ciclo-consentimento@1';
const AGORA = '2026-12-16T11:05:00.000Z';
const DEPOIS = '2026-12-17T09:00:00.000Z';

let db: RotinaDB;
let repo: ConsentRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-consentimento-${crypto.randomUUID()}`);
  repo = new ConsentRepository(db);
});

afterEach(async () => {
  await db.delete();
});

describe('ConsentRepository', () => {
  it('grant devolve o registro com escopo, versão do texto e data', async () => {
    const registro = await repo.grant('cycle', VERSAO, AGORA);

    expect(registro).toMatchObject({ scope: 'cycle', policyVersion: VERSAO, grantedAtUtc: AGORA });
    expect(registro.id).toEqual(expect.any(String));
    expect(registro.revokedAtUtc).toBeUndefined();
  });

  it('grant grava o consentimento em claro na tabela', async () => {
    const registro = await repo.grant('cycle', VERSAO, AGORA);

    expect(await db.consentRecords.get(registro.id)).toMatchObject({ scope: 'cycle', policyVersion: VERSAO, grantedAtUtc: AGORA });
  });

  it('sem nenhum consentimento, isActive é falso', async () => {
    expect(await repo.isActive('cycle', VERSAO)).toBe(false);
  });

  it('depois de grant, isActive é verdadeiro na mesma versão', async () => {
    await repo.grant('cycle', VERSAO, AGORA);

    expect(await repo.isActive('cycle', VERSAO)).toBe(true);
  });

  it('consentimento de versão antiga não está ativo para a versão nova', async () => {
    await repo.grant('cycle', 'ciclo-consentimento@0', AGORA);

    expect(await repo.isActive('cycle', VERSAO)).toBe(false);
  });

  it('revoke marca a data de revogação e não apaga o registro', async () => {
    const registro = await repo.grant('cycle', VERSAO, AGORA);

    await repo.revoke('cycle', DEPOIS);

    expect(await db.consentRecords.get(registro.id)).toMatchObject({ grantedAtUtc: AGORA, revokedAtUtc: DEPOIS });
  });

  it('depois de revoke, isActive é falso', async () => {
    await repo.grant('cycle', VERSAO, AGORA);

    await repo.revoke('cycle', DEPOIS);

    expect(await repo.isActive('cycle', VERSAO)).toBe(false);
  });

  it('revogar o ciclo não afeta o consentimento do balanço', async () => {
    await repo.grant('cycle', VERSAO, AGORA);
    await repo.grant('energy', 'balanco-consentimento@1', AGORA);

    await repo.revoke('cycle', DEPOIS);

    expect(await repo.isActive('energy', 'balanco-consentimento@1')).toBe(true);
  });
});
