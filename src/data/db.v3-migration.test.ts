import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import type { WaterLog } from '../domain/water';
import type { MealItem, MealRecord, Food } from '../domain/nutrition';
import type { WorkoutSession } from '../domain/training/types';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey, type XpEntry } from '../domain/xp';
import { CUT3_TABLES, RotinaDB, SCHEMA_V3, type ProfileRecord } from './db';

/**
 * T-302 (D3-1): `version(3).stores(SCHEMA_V3)`, só com tabelas novas e sem upgrade.
 * Um banco v2 com dados reais (água, refeição, XP) abre na v3 mantendo tudo e
 * ganha as 4 tabelas do corte 3 vazias; um banco v1 chega à v3 com o XP retroativo.
 */

const SP = 'America/Sao_Paulo';
const AGORA = '2026-12-16T12:00:00.000Z';

/** Cópia fiel da `version(1)` publicada (corte 1). */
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

/** Cópia fiel da `version(2)` publicada (corte 2). */
const SCHEMA_V2 = {
  foods: 'id, name, archivedAt',
  mealRecords: 'id, localDate, occurredAtUtc',
  mealItems: 'id, mealRecordId',
  mealTemplates: 'id, archivedAt',
  dietGoals: 'id',
  focusPlans: 'id, archivedAt',
  focusSessions: 'id, planId, status, localDate, startedAtUtc, &openSlot',
  cycleEntries: 'id, createdAtUtc',
  consentRecords: 'id, scope, grantedAtUtc',
  xpLedger: 'id, rewardKey, &awardKey, &reversesId, module, localDate, [module+activityRefId+localDate]',
  weightLogs: 'id, localDate, recordedAtUtc',
  energyProfiles: 'id, effectiveFrom',
  nutritionDays: 'localDate',
};

const PERFIL: ProfileRecord = {
  id: 'singleton',
  adultConfirmedAt: '2026-12-01T10:00:00.000Z',
  adultNoticeVersion: 'v1',
  timeZoneId: SP,
  showReminderDetails: false,
  energyEnabled: true,
};

const AGUA: WaterLog[] = [
  { id: 'w1', amountMl: 250, occurredAtUtc: '2026-12-15T10:00:00.000Z', timeZoneId: SP, source: 'manual' },
  { id: 'w2', amountMl: 500, occurredAtUtc: '2026-12-15T14:00:00.000Z', timeZoneId: SP, source: 'reminder', occurrenceKey: 'rp-agua#2026-12-15T14:00' },
];

const ALIMENTO: Food = {
  id: 'f1',
  name: 'Arroz',
  baseQuantityMilli: 100_000,
  baseUnit: 'g',
  perBase: { energyMilliKcal: 130_000, proteinMg: 2_500, carbsMg: 28_000, fatMg: 300 },
  revision: 1,
  createdAtUtc: AGORA,
  updatedAtUtc: AGORA,
};

const REFEICAO: MealRecord = { id: 'mr1', mealType: 'lunch', occurredAtUtc: AGORA, localDate: '2026-12-16', timeZoneId: SP, createdAtUtc: AGORA };

const ITEM: MealItem = {
  id: 'mi1',
  mealRecordId: 'mr1',
  foodId: 'f1',
  foodNameSnapshot: 'Arroz',
  baseQuantityMilliSnapshot: 100_000,
  baseUnitSnapshot: 'g',
  perBaseSnapshot: ALIMENTO.perBase,
  consumedQuantityMilli: 150_000,
  totals: { energyMilliKcal: 195_000, proteinMg: 3_750, carbsMg: 42_000, fatMg: 450 },
};

function sessao(id: string, status: WorkoutSession['status']): WorkoutSession {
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
  };
}

const XP_EXISTENTE: XpEntry = {
  id: 'xp1',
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
};

let contador = 0;
const abertos: Dexie[] = [];
const nomes: string[] = [];

function novoNome(): string {
  contador += 1;
  const nome = `teste-migracao-v3-${contador}-${crypto.randomUUID()}`;
  nomes.push(nome);
  return nome;
}

afterEach(async () => {
  for (const db of abertos.splice(0)) db.close();
  for (const nome of nomes.splice(0)) await Dexie.delete(nome);
});

/** Banco como o corte 2 deixava (v1 + v2), com dados reais. */
async function criarBancoV2(nome: string, sessoes: WorkoutSession[] = [sessao('s1', 'completed')]): Promise<void> {
  const antigo = new Dexie(nome);
  antigo.version(1).stores(SCHEMA_V1);
  antigo.version(2).stores(SCHEMA_V2);
  await antigo.open();
  await antigo.table('profile').put(PERFIL);
  await antigo.table('waterLogs').bulkAdd(AGUA);
  await antigo.table('foods').add(ALIMENTO);
  await antigo.table('mealRecords').add(REFEICAO);
  await antigo.table('mealItems').add(ITEM);
  await antigo.table('workoutSessions').bulkAdd(sessoes);
  await antigo.table('xpLedger').add(XP_EXISTENTE);
  antigo.close();
}

/** Banco como o corte 1 deixava (só v1). */
async function criarBancoV1(nome: string, sessoes: WorkoutSession[]): Promise<void> {
  const antigo = new Dexie(nome);
  antigo.version(1).stores(SCHEMA_V1);
  await antigo.open();
  await antigo.table('workoutSessions').bulkAdd(sessoes);
  await antigo.table('waterLogs').bulkAdd(AGUA);
  antigo.close();
}

async function abrir(nome: string): Promise<RotinaDB> {
  const db = new RotinaDB(nome);
  abertos.push(db);
  await db.open();
  return db;
}

describe('RotinaDB: schema v3', () => {
  it('um banco novo nasce na versão 3', async () => {
    const db = await abrir(novoNome());
    expect(db.verno).toBe(3);
  });

  it('um banco novo tem as 4 tabelas do corte 3', async () => {
    const db = await abrir(novoNome());
    const nomesTabelas = db.tables.map((t) => t.name);
    for (const t of CUT3_TABLES) expect(nomesTabelas, t).toContain(t);
  });

  it('as tabelas do corte 3 têm as chaves e os índices de SCHEMA_V3', async () => {
    const db = await abrir(novoNome());
    expect(db.table('foodPrefs').schema.primKey.name).toBe('foodRef');
    expect(db.table('mealSchedules').schema.idxByName).toHaveProperty('recurrencePlanId');
    expect(db.table('mealDayStatus').schema.idxByName['[scheduleId+localDate]']?.unique).toBe(true);
    expect(db.table('trainingCarryovers').schema.idxByName).toHaveProperty('[planId+cycleStartAdvance]');
    expect(Object.keys(SCHEMA_V3).sort()).toEqual([...CUT3_TABLES].sort());
  });

  it('o índice único de mealDayStatus recusa um segundo estado da mesma refeição no mesmo dia', async () => {
    const db = await abrir(novoNome());
    const base = { scheduleId: 'ms1', localDate: '2026-12-16', state: 'eaten' as const, updatedAtUtc: AGORA };
    await db.table('mealDayStatus').add({ id: 'st1', ...base });
    await expect(db.table('mealDayStatus').add({ id: 'st2', ...base, state: 'postponed' })).rejects.toThrow();
    expect(await db.table('mealDayStatus').count()).toBe(1);
  });

  it('a mesma refeição pode ter estado em dias diferentes', async () => {
    const db = await abrir(novoNome());
    const base = { scheduleId: 'ms1', state: 'eaten' as const, updatedAtUtc: AGORA };
    await db.table('mealDayStatus').add({ id: 'st1', ...base, localDate: '2026-12-16' });
    await db.table('mealDayStatus').add({ id: 'st2', ...base, localDate: '2026-12-17' });
    expect(await db.table('mealDayStatus').count()).toBe(2);
  });
});

describe('migração v2 → v3', () => {
  it('abrir um banco v2 com a RotinaDB o leva para a versão 3', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    expect(db.verno).toBe(3);
  });

  it('a água do corte 1 continua igual', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    expect(await db.waterLogs.orderBy('occurredAtUtc').toArray()).toEqual(AGUA);
  });

  it('o alimento, a refeição e o item do corte 2 continuam iguais', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    expect(await db.foods.toArray()).toEqual([ALIMENTO]);
    expect(await db.mealRecords.toArray()).toEqual([REFEICAO]);
    expect(await db.mealItems.toArray()).toEqual([ITEM]);
  });

  it('o XP do corte 2 continua igual e não ganha award retroativo de novo', async () => {
    const nome = novoNome();
    await criarBancoV2(nome, [sessao('s1', 'completed'), sessao('s2', 'completed')]);
    const db = await abrir(nome);
    // O upgrade da v2 já rodou no corte 2; a v3 não tem upgrade: s2 continua sem award.
    expect(await db.xpLedger.toArray()).toEqual([XP_EXISTENTE]);
  });

  it('o perfil (com o Balanço ligado) e as sessões de treino continuam iguais', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    expect(await db.profile.get('singleton')).toEqual(PERFIL);
    expect(await db.workoutSessions.toArray()).toEqual([sessao('s1', 'completed')]);
  });

  it('as 4 tabelas do corte 3 existem e estão vazias depois da migração', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    for (const t of CUT3_TABLES) expect(await db.table(t).count(), t).toBe(0);
  });

  it('depois da migração as tabelas do corte 3 aceitam gravação', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const db = await abrir(nome);
    await db.table('foodPrefs').put({ foodRef: 'taco:3', lastUsedAtUtc: AGORA, useCount: 1 });
    expect(await db.table('foodPrefs').get('taco:3')).toEqual({ foodRef: 'taco:3', lastUsedAtUtc: AGORA, useCount: 1 });
  });

  it('reabrir o banco já migrado mantém a versão 3 e os dados', async () => {
    const nome = novoNome();
    await criarBancoV2(nome);
    const primeira = await abrir(nome);
    await primeira.table('foodPrefs').put({ foodRef: 'taco:3', lastUsedAtUtc: AGORA, useCount: 1 });
    primeira.close();
    const segunda = await abrir(nome);
    expect(segunda.verno).toBe(3);
    expect(await segunda.waterLogs.count()).toBe(AGUA.length);
    expect(await segunda.table('foodPrefs').count()).toBe(1);
  });
});

describe('migração v1 → v3', () => {
  it('abrir um banco v1 com a RotinaDB o leva direto para a versão 3', async () => {
    const nome = novoNome();
    await criarBancoV1(nome, [sessao('s1', 'completed')]);
    const db = await abrir(nome);
    expect(db.verno).toBe(3);
  });

  it('roda o XP retroativo da v2 só para os treinos concluídos', async () => {
    const nome = novoNome();
    await criarBancoV1(nome, [sessao('s1', 'completed'), sessao('s2', 'skipped'), sessao('s3', 'completed')]);
    const db = await abrir(nome);
    const chaves = (await db.xpLedger.toArray()).map((e) => e.rewardKey).sort();
    expect(chaves).toEqual([trainingRewardKey('plano-abc#s1'), trainingRewardKey('plano-abc#s3')]);
  });

  it('mantém a água e cria as tabelas do corte 2 e do corte 3', async () => {
    const nome = novoNome();
    await criarBancoV1(nome, []);
    const db = await abrir(nome);
    expect(await db.waterLogs.count()).toBe(AGUA.length);
    expect(await db.foods.count()).toBe(0);
    for (const t of CUT3_TABLES) expect(await db.table(t).count(), t).toBe(0);
  });
});
