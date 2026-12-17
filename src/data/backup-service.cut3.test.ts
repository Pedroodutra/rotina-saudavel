import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_DATA_TABLES,
  CUT3_TABLES,
  RotinaDB,
  USER_DATA_TABLES,
  type FoodPrefRecord,
  type MealDayStatusRecord,
  type MealScheduleRecord,
  type TrainingCarryoverRecord,
} from './db';
import { FieldCipher } from './field-cipher';
import { BackupService } from './backup-service';
import { BackupError, decryptBackup, encryptBackup, type BackupErrorReason, type BackupPayload } from '../domain/backup';

/**
 * T-302 (D3-10): backup com as tabelas do corte 3.
 *  - O export escreve uma tabela do corte 3 SÓ quando ela tem registros
 *    (os testes antigos fixam o conjunto exato do payload com elas vazias).
 *  - A importação aceita a ausência (ficam vazias) e a presença das 4.
 *  - Envelope e payload continuam na versão 1. Falha na transação ⇒ rollback.
 */

const SENHA = 'senha-forte-da-Ana-123';
const SP = 'America/Sao_Paulo';
/** PBKDF2 com 600.000 iterações reais. */
const TEMPO = 30_000;
const AGORA = '2026-12-16T12:00:00.000Z';

interface Aparelho {
  db: RotinaDB;
  cipher: FieldCipher;
  service: BackupService;
}

const abertos: RotinaDB[] = [];

async function novoAparelho(rotulo: string): Promise<Aparelho> {
  const db = new RotinaDB(`teste-backup-c3-${rotulo}-${crypto.randomUUID()}`);
  abertos.push(db);
  const cipher = new FieldCipher(db);
  await cipher.init();
  return { db, cipher, service: new BackupService(db, cipher) };
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (abertos.length > 0) await abertos.pop()?.delete();
});

// ---------------------------------------------------------------------------
// Sementes
// ---------------------------------------------------------------------------

async function semearBase({ db }: Aparelho, p: string): Promise<void> {
  await db.profile.put({ id: 'singleton', adultConfirmedAt: '2026-12-01T10:00:00.000Z', adultNoticeVersion: 'v1', timeZoneId: SP, showReminderDetails: false });
  await db.waterLogs.put({ id: `${p}-w1`, amountMl: 250, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: SP, source: 'manual' });
  await db.recurrencePlans.put({ id: `${p}-rp-almoco`, moduleType: 'meal', rule: { type: 'daily', times: ['12:30'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true });
}

function prefDe(p: string): FoodPrefRecord {
  return { foodRef: `taco:${p === 'o' ? 3 : 488}`, lastUsedAtUtc: AGORA, useCount: 4, lastMeasureId: 'unidade', measureGramsOverride: { unidade: 60 } };
}

function horarioDe(p: string): MealScheduleRecord {
  return {
    id: `${p}-ms1`,
    recurrencePlanId: `${p}-rp-almoco`,
    mealType: 'lunch',
    label: 'Almoço',
    plannedItems: [
      {
        foodId: 'taco:3',
        foodNameSnapshot: 'Arroz, tipo 1, cozido',
        baseQuantityMilliSnapshot: 100_000,
        baseUnitSnapshot: 'g',
        perBaseSnapshot: { energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 },
        defaultQuantityMilli: 150_000,
      },
    ],
    remindersMinutesBefore: [15, 5, 0],
    createdAtUtc: AGORA,
    updatedAtUtc: AGORA,
  };
}

function estadoDe(p: string): MealDayStatusRecord {
  return { id: `${p}-st1`, scheduleId: `${p}-ms1`, localDate: '2026-12-16', state: 'postponed', postponedToUtc: '2026-12-16T16:00:00.000Z', updatedAtUtc: AGORA };
}

function extraDe(p: string): TrainingCarryoverRecord {
  return {
    id: `${p}-tc1`,
    planId: `${p}-tp1`,
    cycleStartAdvance: 0,
    fromSessionId: `${p}-ws1`,
    fromDayId: 'A',
    toDayId: 'C',
    exerciseId: 'ex-supino',
    planned: { exerciseId: 'ex-supino', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 },
    status: 'pending',
    createdAtUtc: AGORA,
  };
}

/** Um registro em cada tabela do corte 3. */
async function semearCorte3({ db }: Aparelho, p: string): Promise<void> {
  await db.table('foodPrefs').put(prefDe(p));
  await db.table('mealSchedules').put(horarioDe(p));
  await db.table('mealDayStatus').put(estadoDe(p));
  await db.table('trainingCarryovers').put(extraDe(p));
}

async function fotografar(db: RotinaDB): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of [...ALL_DATA_TABLES, 'keys'] as const) foto[t] = await db.table(t).toArray();
  return foto;
}

async function exportarPayload(a: Aparelho): Promise<BackupPayload> {
  return decryptBackup(await (await a.service.exportFile(SENHA)).text(), SENHA);
}

/** Backup do corte 2 montado à mão: todas as USER_DATA_TABLES, nenhuma do corte 3. */
function payloadCorte2(): BackupPayload {
  const tables: Record<string, unknown[]> = {};
  for (const t of USER_DATA_TABLES) tables[t] = [];
  tables.waterLogs = [{ id: 'b-w1', amountMl: 300, occurredAtUtc: '2026-12-10T10:00:00.000Z', timeZoneId: SP, source: 'manual' }];
  return { schemaVersion: 1, exportedAtUtc: '2026-12-16T11:00:00.000Z', tables };
}

/** Backup do corte 3 montado à mão: as do corte 2 e as 4 do corte 3 com um registro cada. */
function payloadCorte3(): BackupPayload {
  const base = payloadCorte2();
  base.tables.recurrencePlans = [{ id: 'b-rp-almoco', moduleType: 'meal', rule: { type: 'daily', times: ['12:30'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true }];
  base.tables.foodPrefs = [prefDe('b')];
  base.tables.mealSchedules = [{ ...horarioDe('b'), recurrencePlanId: 'b-rp-almoco' }];
  base.tables.mealDayStatus = [estadoDe('b')];
  base.tables.trainingCarryovers = [extraDe('b')];
  return base;
}

async function arquivoDe(payload: BackupPayload): Promise<string> {
  return JSON.stringify(await encryptBackup(payload, SENHA));
}

async function esperarBackupError(promessa: Promise<unknown>, reason: BackupErrorReason): Promise<void> {
  const erro: unknown = await promessa.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(BackupError);
  expect((erro as BackupError).reason).toBe(reason);
}

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

describe('BackupService.exportFile (corte 3)', () => {
  let origem: Aparelho;

  beforeEach(async () => {
    origem = await novoAparelho('origem');
    await semearBase(origem, 'o');
  });

  it('com as tabelas do corte 3 vazias, o payload tem exatamente USER_DATA_TABLES', { timeout: TEMPO }, async () => {
    const payload = await exportarPayload(origem);
    expect(Object.keys(payload.tables).sort()).toEqual([...USER_DATA_TABLES].sort());
  });

  it('com registros nas 4 tabelas do corte 3, o payload as inclui', { timeout: TEMPO }, async () => {
    await semearCorte3(origem, 'o');
    const payload = await exportarPayload(origem);
    expect(Object.keys(payload.tables).sort()).toEqual([...USER_DATA_TABLES, ...CUT3_TABLES].sort());
  });

  it('cada tabela do corte 3 sai igual ao banco', { timeout: TEMPO }, async () => {
    await semearCorte3(origem, 'o');
    const payload = await exportarPayload(origem);
    for (const t of CUT3_TABLES) expect(payload.tables[t], t).toEqual(await origem.db.table(t).toArray());
  });

  it('só a tabela do corte 3 com registros entra (foodPrefs sim, as outras 3 não)', { timeout: TEMPO }, async () => {
    await origem.db.table('foodPrefs').put(prefDe('o'));
    const payload = await exportarPayload(origem);
    expect(payload.tables.foodPrefs).toEqual([prefDe('o')]);
    for (const t of ['mealSchedules', 'mealDayStatus', 'trainingCarryovers']) expect(payload.tables, t).not.toHaveProperty(t);
  });

  it('o payload continua com schemaVersion 1 e o envelope com version 1', { timeout: TEMPO }, async () => {
    await semearCorte3(origem, 'o');
    const texto = await (await origem.service.exportFile(SENHA)).text();
    expect((JSON.parse(texto) as { version: number }).version).toBe(1);
    expect((await decryptBackup(texto, SENHA)).schemaVersion).toBe(1);
  });

  it('exportar não altera o banco', { timeout: TEMPO }, async () => {
    await semearCorte3(origem, 'o');
    const antes = await fotografar(origem.db);
    await origem.service.exportFile(SENHA);
    expect(await fotografar(origem.db)).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Importar
// ---------------------------------------------------------------------------

describe('BackupService.importFile (corte 3)', () => {
  let destino: Aparelho;

  beforeEach(async () => {
    destino = await novoAparelho('destino');
    await semearBase(destino, 'd');
    await semearCorte3(destino, 'd');
  });

  it('round-trip: exportar de um aparelho e importar no outro leva as 4 tabelas iguais', { timeout: TEMPO }, async () => {
    const origem = await novoAparelho('origem');
    await semearBase(origem, 'o');
    await semearCorte3(origem, 'o');

    await destino.service.importFile(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    for (const t of CUT3_TABLES) expect(await destino.db.table(t).toArray(), t).toEqual(await origem.db.table(t).toArray());
  });

  it('round-trip: o horário de refeição volta com a recorrência meal', { timeout: TEMPO }, async () => {
    const origem = await novoAparelho('origem');
    await semearBase(origem, 'o');
    await semearCorte3(origem, 'o');

    await destino.service.importFile(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    expect(await destino.db.recurrencePlans.get('o-rp-almoco')).toMatchObject({ moduleType: 'meal' });
    expect(await destino.db.table('mealSchedules').get('o-ms1')).toEqual(horarioDe('o'));
  });

  it('aceita um backup com as 4 tabelas do corte 3 e grava os registros', { timeout: TEMPO }, async () => {
    await expect(destino.service.importFile(await arquivoDe(payloadCorte3()), SENHA)).resolves.toBeUndefined();

    expect(await destino.db.table('foodPrefs').toArray()).toEqual([prefDe('b')]);
    expect(await destino.db.table('mealDayStatus').toArray()).toEqual([estadoDe('b')]);
    expect(await destino.db.table('trainingCarryovers').toArray()).toEqual([extraDe('b')]);
  });

  it('aceita um backup do corte 2 (sem as tabelas do corte 3) e grava os dados dele', { timeout: TEMPO }, async () => {
    await expect(destino.service.importFile(await arquivoDe(payloadCorte2()), SENHA)).resolves.toBeUndefined();

    expect(await destino.db.waterLogs.toArray()).toEqual(payloadCorte2().tables.waterLogs);
  });

  it('um backup sem as tabelas do corte 3 deixa essas tabelas vazias (nada do destino sobra)', { timeout: TEMPO }, async () => {
    await destino.service.importFile(await arquivoDe(payloadCorte2()), SENHA);

    for (const t of CUT3_TABLES) expect(await destino.db.table(t).count(), t).toBe(0);
  });

  it('um backup com só uma tabela do corte 3 grava essa e esvazia as outras', { timeout: TEMPO }, async () => {
    const payload = payloadCorte2();
    payload.tables.foodPrefs = [prefDe('b')];

    await destino.service.importFile(await arquivoDe(payload), SENHA);

    expect(await destino.db.table('foodPrefs').toArray()).toEqual([prefDe('b')]);
    for (const t of ['mealSchedules', 'mealDayStatus', 'trainingCarryovers']) expect(await destino.db.table(t).count(), t).toBe(0);
  });

  it('tabela do corte 3 que não é lista é rejeitada com invalid_format, antes da transação', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const payload = payloadCorte2();
    (payload.tables as Record<string, unknown>).mealSchedules = { id: 'x' };
    const texto = await arquivoDe(payload);
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('a fila de eventos do service worker não é uma tabela aceita no backup', { timeout: TEMPO }, async () => {
    const payload = payloadCorte2();
    payload.tables.events = [{ id: 'e1', type: 'water', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: SP }];

    await esperarBackupError(destino.service.importFile(await arquivoDe(payload), SENHA), 'invalid_format');
  });

  it('falha injetada numa tabela do corte 3 (mealDayStatus) desfaz tudo', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const texto = await arquivoDe(payloadCorte3());
    let falhou = false;
    destino.db.table('mealDayStatus').hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('falha injetada na última tabela do corte 3 (trainingCarryovers) desfaz também as do corte 1 e 2', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const texto = await arquivoDe(payloadCorte3());
    let falhou = false;
    destino.db.table('trainingCarryovers').hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await destino.db.waterLogs.toArray()).toEqual(antes.waterLogs);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('mantém a chave local do destino intacta', { timeout: TEMPO }, async () => {
    const chaveAntes = await destino.db.keys.toArray();

    await destino.service.importFile(await arquivoDe(payloadCorte3()), SENHA);

    expect(await destino.db.keys.toArray()).toEqual(chaveAntes);
  });
});
