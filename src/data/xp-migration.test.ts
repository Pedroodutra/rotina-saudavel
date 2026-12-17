import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../domain/training/types';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey, type XpEntry } from '../domain/xp';
import { RotinaDB } from './db';
import { backfillTrainingXp } from './xp-backfill';

/**
 * T-105 (H13, D4): XP retroativo. Um banco criado só com o schema v1 (corte 1),
 * ao ser aberto pela RotinaDB (v2), ganha 40 XP para cada treino concluído.
 */

const AGORA = '2026-12-16T10:00:00.000Z';
const DEPOIS = '2026-12-16T11:00:00.000Z';

/** Cópia fiel da `version(1)` publicada no corte 1 (db.ts). */
const SCHEMA_V1 = {
  profile: 'id',
  keys: 'id',
  recurrencePlans: 'id, moduleType',
  waterSettings: 'id',
  waterLogs: 'id, occurredAtUtc, &occurrenceKey',
  medicationPlans: 'id, recurrencePlanId, archivedAt',
  medicationLogs: 'id, medicationPlanId, &occurrenceKey, recordedAtUtc',
  exercises: 'id, name, archivedAt',
  trainingPlans: 'id, isActive',
  trainingQueue: 'planId',
  workoutSessions: 'id, planId, occurrenceKey, status, startedAtUtc',
  setLogs: 'id, sessionId, exerciseId, [exerciseId+loggedAtUtc]',
  restTimers: 'id, sessionId, status',
};

let contadorBanco = 0;
let nome: string;
const abertos: Dexie[] = [];

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  nome = `teste-migracao-xp-${contadorBanco}`;
});

afterEach(() => {
  for (const db of abertos.splice(0)) db.close();
});

function sessao(id: string, status: WorkoutSession['status'], overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id,
    planId: 'plano-abc',
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `plano-abc#${id}`,
    status,
    startedAtUtc: '2026-11-02T10:00:00.000Z',
    endedAtUtc: '2026-11-02T11:00:00.000Z',
    ...overrides,
  };
}

/** Cria o banco como o corte 1 deixava: só a version(1), com as sessões dadas. */
async function criarBancoV1(sessoes: WorkoutSession[]): Promise<void> {
  const antigo = new Dexie(nome);
  antigo.version(1).stores(SCHEMA_V1);
  await antigo.open();
  await antigo.table('workoutSessions').bulkAdd(sessoes);
  antigo.close();
}

async function abrirV2(): Promise<RotinaDB> {
  const db = new RotinaDB(nome);
  abertos.push(db);
  await db.open();
  return db;
}

function semFim(s: WorkoutSession): WorkoutSession {
  const { endedAtUtc: _fim, ...resto } = s;
  return resto;
}

const SESSOES_MISTAS = [
  sessao('s1', 'completed'),
  sessao('s2', 'skipped'),
  sessao('s3', 'completed', { startedAtUtc: '2026-11-04T10:00:00.000Z', endedAtUtc: '2026-11-04T11:00:00.000Z' }),
  sessao('s4', 'discarded'),
  semFim(sessao('s5', 'in_progress')),
];

describe('migração v1 → v2: XP retroativo', () => {
  it('abrir um banco v1 com a RotinaDB o leva para a versão 2', async () => {
    await criarBancoV1(SESSOES_MISTAS);
    const db = await abrirV2();
    expect(db.verno).toBe(3);
  });

  it('a migração mantém as sessões de treino do corte 1', async () => {
    await criarBancoV1(SESSOES_MISTAS);
    const db = await abrirV2();
    expect(await db.workoutSessions.count()).toBe(SESSOES_MISTAS.length);
  });

  it('só as sessões concluídas recebem award retroativo', async () => {
    await criarBancoV1(SESSOES_MISTAS);
    const db = await abrirV2();
    const chaves = (await db.xpLedger.toArray()).map((e) => e.rewardKey).sort();
    expect(chaves).toEqual([trainingRewardKey('plano-abc#s1'), trainingRewardKey('plano-abc#s3')]);
  });

  it('cada award retroativo vale 40 XP com a regra xp-rules@1', async () => {
    await criarBancoV1(SESSOES_MISTAS);
    const db = await abrirV2();
    const ledger = await db.xpLedger.toArray();
    expect(ledger).toHaveLength(2);
    for (const e of ledger) {
      expect(e).toMatchObject({ entryType: 'award', module: 'training', xpAmount: TRAINING_COMPLETED_XP, ruleId: XP_RULES_VERSION });
    }
  });

  it('o award retroativo tem awardKey = rewardKey, aponta para a sessão e para o plano', async () => {
    await criarBancoV1([sessao('s1', 'completed')]);
    const db = await abrirV2();
    expect((await db.xpLedger.toArray())[0]).toMatchObject({
      rewardKey: trainingRewardKey('plano-abc#s1'),
      awardKey: trainingRewardKey('plano-abc#s1'),
      sourceRef: 's1',
      activityRefId: 'plano-abc',
    });
  });

  it('o award retroativo tem a data local no formato AAAA-MM-DD', async () => {
    await criarBancoV1([sessao('s1', 'completed')]);
    const db = await abrirV2();
    expect((await db.xpLedger.toArray())[0]?.localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('reabrir o banco já migrado não cria awards novos', async () => {
    await criarBancoV1(SESSOES_MISTAS);
    const primeira = await abrirV2();
    const antes = await primeira.xpLedger.toArray();
    primeira.close();
    const segunda = await abrirV2();
    expect(antes).toHaveLength(2);
    expect(await segunda.xpLedger.toArray()).toEqual(antes);
  });
});

describe('backfillTrainingXp', () => {
  async function rodar(db: RotinaDB, nowUtc = AGORA): Promise<number> {
    return db.transaction('rw', db.workoutSessions, db.xpLedger, () =>
      backfillTrainingXp(db.table<WorkoutSession, string>('workoutSessions'), db.table<XpEntry, string>('xpLedger'), nowUtc),
    );
  }

  it('devolve quantos awards criou (um por sessão concluída)', async () => {
    const db = await abrirV2();
    await db.workoutSessions.bulkAdd(SESSOES_MISTAS);
    expect(await rodar(db)).toBe(2);
  });

  it('grava o award com createdAtUtc = nowUtc', async () => {
    const db = await abrirV2();
    await db.workoutSessions.add(sessao('s1', 'completed'));
    await rodar(db);
    expect((await db.xpLedger.toArray())[0]?.createdAtUtc).toBe(AGORA);
  });

  it('rodar duas vezes deixa o mesmo ledger (idempotente)', async () => {
    const db = await abrirV2();
    await db.workoutSessions.bulkAdd(SESSOES_MISTAS);
    await rodar(db, AGORA);
    const antes = await db.xpLedger.toArray();
    await rodar(db, DEPOIS);
    expect(antes).toHaveLength(2);
    expect(await db.xpLedger.toArray()).toEqual(antes);
  });

  it('na segunda rodada devolve 0 (a primeira criou 2)', async () => {
    const db = await abrirV2();
    await db.workoutSessions.bulkAdd(SESSOES_MISTAS);
    const primeira = await rodar(db);
    expect([primeira, await rodar(db)]).toEqual([2, 0]);
  });

  it('não premia de novo uma ocorrência que já tem award, mas premia as outras', async () => {
    const db = await abrirV2();
    await db.workoutSessions.bulkAdd([sessao('s1', 'completed'), sessao('s3', 'completed')]);
    await db.xpLedger.add({
      id: 'award-existente',
      rewardKey: trainingRewardKey('plano-abc#s1'),
      awardKey: trainingRewardKey('plano-abc#s1'),
      entryType: 'award',
      module: 'training',
      activityRefId: 'plano-abc',
      sourceRef: 's1',
      localDate: '2026-11-02',
      xpAmount: TRAINING_COMPLETED_XP,
      ruleId: XP_RULES_VERSION,
      createdAtUtc: AGORA,
    });
    expect(await rodar(db)).toBe(1);
    expect(await db.xpLedger.where('awardKey').equals(trainingRewardKey('plano-abc#s1')).count()).toBe(1);
  });
});
