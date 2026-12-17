import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../domain/training/types';
import type { XpEntry } from '../domain/xp';
import { RotinaDB } from './db';
import { backfillTrainingXp } from './xp-backfill';

/**
 * Revisão final do corte 2 (S2): uma sessão concluída com data corrompida não pode
 * abortar a migração (o app ficaria sem abrir). Ela ganha o XP com a data de `nowUtc`.
 */

const AGORA = '2026-12-16T10:00:00.000Z';
let db: RotinaDB;

beforeEach(async () => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  db = new RotinaDB('backfill-review');
  await db.open();
});

afterEach(() => db.close());

function sessao(id: string, startedAtUtc: string, endedAtUtc?: string): WorkoutSession {
  return {
    id,
    planId: 'plano',
    planRevisionSnapshot: 1,
    dayId: 'dia',
    dayLabelSnapshot: 'A',
    occurrenceKey: `plano#${id}`,
    status: 'completed',
    startedAtUtc,
    ...(endedAtUtc === undefined ? {} : { endedAtUtc }),
  } as WorkoutSession;
}

async function rodar(): Promise<number> {
  return db.transaction('rw', db.workoutSessions, db.xpLedger, () =>
    backfillTrainingXp(db.table<WorkoutSession, string>('workoutSessions'), db.table<XpEntry, string>('xpLedger'), AGORA),
  );
}

describe('backfillTrainingXp com datas corrompidas', () => {
  it('não lança e premia todas as sessões concluídas, inclusive a de data inválida', async () => {
    await db.workoutSessions.bulkAdd([
      sessao('ok', '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z'),
      sessao('lixo', 'lixo'),
      sessao('fim-lixo', '2026-11-03T10:00:00.000Z', 'lixo'),
    ]);
    await expect(rodar()).resolves.toBe(3);
    const porSessao = new Map((await db.xpLedger.toArray()).map((e) => [e.sourceRef, e.localDate]));
    expect(porSessao.get('lixo')).toMatch(/^2026-12-1[56]$/);
    expect(porSessao.get('fim-lixo')).toBe('2026-11-03');
  });
});
