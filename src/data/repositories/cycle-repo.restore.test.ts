import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { openJson } from '../sealed';
import type { CycleEntry } from '../../domain/cycle';
import { ConsentRepository } from './consent-repo';
import { CycleRepository } from './cycle-repo';
import { ProfileRepository } from './profile-repo';

/**
 * T-112 complemento: `CycleRepository.restore(entry, nowUtc)` regrava um registro
 * removido (o "Desfazer") com o MESMO id e a MESMA data de criação.
 * - Exige o módulo ligado.
 * - Valida com `validateCycleEntry`.
 * - Grava só se o id não existir (se existir, erro e nada muda).
 * - Cifra fora da transação; dentro, só lê e grava.
 */

const CRIADO = '2026-12-16T09:00:00.000Z';
const AGORA = '2026-12-16T18:00:00.000Z';

const REGISTRO: CycleEntry = {
  id: 'ciclo-123',
  entryType: 'bleeding_start',
  occurredOn: '2026-12-15',
  symptoms: ['cramps', 'fatigue'],
  energyLevel: 2,
  notes: 'volta inteiro',
  createdAtUtc: CRIADO,
};

let db: RotinaDB;
let cipher: FieldCipher;
let repo: CycleRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-ciclo-restore-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  repo = new CycleRepository(db, cipher, new ConsentRepository(db));
  await new ProfileRepository(db).confirmAdult('2026-12-01T10:00:00.000Z');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

describe('CycleRepository.restore (T-112)', () => {
  it('regrava com o mesmo id, o mesmo conteúdo e a data de criação original', async () => {
    await repo.enable(CRIADO);

    const restaurado = await repo.restore(REGISTRO, AGORA);

    expect(restaurado).toEqual(REGISTRO);
    expect(await repo.list()).toEqual([REGISTRO]);
    const gravado = await db.cycleEntries.get(REGISTRO.id);
    expect(gravado?.createdAtUtc).toBe(CRIADO);
  });

  it('desfaz uma remoção de verdade: salvar, remover e restaurar volta ao mesmo registro', async () => {
    await repo.enable(CRIADO);
    const salvo = await repo.save({ entryType: 'daily_log', occurredOn: '2026-12-14', symptoms: [] }, CRIADO);
    await repo.remove(salvo.id);

    await repo.restore(salvo, AGORA);

    expect(await repo.list()).toEqual([salvo]);
  });

  it('o conteúdo continua cifrado (nada em claro no banco)', async () => {
    await repo.enable(CRIADO);
    await repo.restore(REGISTRO, AGORA);

    const gravado = await db.cycleEntries.get(REGISTRO.id);
    if (!gravado) throw new Error('registro restaurado não encontrado');
    expect(JSON.stringify(gravado)).not.toContain('volta inteiro');
    expect(await openJson(cipher, gravado.payloadEnc)).toMatchObject({ notes: 'volta inteiro' });
  });

  it('com o módulo desligado, recusa e não grava', async () => {
    await expect(repo.restore(REGISTRO, AGORA)).rejects.toThrow(/desligado/i);
    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('registro inválido é recusado e nada é gravado', async () => {
    await repo.enable(CRIADO);
    const invalido = { ...REGISTRO, energyLevel: 9 } as unknown as CycleEntry;

    await expect(repo.restore(invalido, AGORA)).rejects.toThrow(/inválido/i);
    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('se o id já existe, dá erro e não sobrescreve', async () => {
    await repo.enable(CRIADO);
    await repo.restore(REGISTRO, AGORA);

    await expect(repo.restore({ ...REGISTRO, notes: 'outra coisa' }, AGORA)).rejects.toThrow(/já existe/i);
    expect((await repo.list())[0]?.notes).toBe('volta inteiro');
  });

  it('cifra antes de abrir a transação', async () => {
    await repo.enable(CRIADO);
    const ordem: string[] = [];
    const cifrar = cipher.encrypt.bind(cipher);
    vi.spyOn(cipher, 'encrypt').mockImplementation(async (texto: string) => {
      ordem.push('seal');
      return cifrar(texto);
    });
    const transacao = db.transaction.bind(db) as (...args: unknown[]) => unknown;
    vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
      ordem.push('transaction');
      return transacao(...args);
    }) as typeof db.transaction);

    await repo.restore(REGISTRO, AGORA);

    expect(ordem.indexOf('seal')).toBeGreaterThanOrEqual(0);
    expect(ordem.indexOf('seal')).toBeLessThan(ordem.lastIndexOf('transaction'));
  });
});
