import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RotinaDB } from './db';

/**
 * T-105 (D2/D4): o `upgrade` da v2 roda só em quem já tinha a v1.
 * Um banco novo nasce direto na versão 2 e não chama o XP retroativo.
 */

const { backfillEspiao } = vi.hoisted(() => ({ backfillEspiao: vi.fn(() => Promise.resolve(0)) }));

vi.mock('./xp-backfill', () => ({ backfillTrainingXp: backfillEspiao }));

let contadorBanco = 0;
let db: RotinaDB;

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  backfillEspiao.mockClear();
  db = new RotinaDB(`teste-banco-novo-${contadorBanco}`);
});

afterEach(() => {
  db.close();
});

describe('banco novo (sem versão 1 anterior)', () => {
  it('abrir um banco novo não roda o upgrade do XP retroativo', async () => {
    await db.open();
    expect(backfillEspiao).not.toHaveBeenCalled();
  });

  it('o upgrade roda uma vez quando o banco vem da versão 1 (controle do espião)', async () => {
    const nome = `teste-banco-v1-${contadorBanco}`;
    const antigo = new Dexie(nome);
    antigo.version(1).stores({ workoutSessions: 'id, planId, occurrenceKey, status, startedAtUtc' });
    await antigo.open();
    antigo.close();
    const migrado = new RotinaDB(nome);
    await migrado.open();
    migrado.close();
    expect(backfillEspiao).toHaveBeenCalledTimes(1);
  });
});
