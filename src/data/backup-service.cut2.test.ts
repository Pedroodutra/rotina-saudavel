import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKUP_V1_TABLES,
  CUT2_TABLES,
  RotinaDB,
  USER_DATA_TABLES,
  type CycleEntryRecord,
  type EnergyProfileRecord,
  type FocusSessionRecord,
  type NutritionDayRecord,
  type WeightLogRecord,
} from './db';
import { FieldCipher } from './field-cipher';
import { openJson, sealJson } from './sealed';
import { BackupService } from './backup-service';
import { ConsentRepository } from './repositories/consent-repo';
import { CycleRepository } from './repositories/cycle-repo';
import { BackupError, decryptBackup, encryptBackup, type BackupErrorReason, type BackupPayload } from '../domain/backup';
import type { CycleEntry } from '../domain/cycle';
import type { EnergyProfile, WeightLog } from '../domain/energy';
import type { DietGoals, Food, MealItem, MealRecord, MealTemplate } from '../domain/nutrition';
import type { FocusPlan } from '../domain/focus';
import type { ConsentRecord } from '../domain/consent';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey, type XpEntry } from '../domain/xp';
import type { WorkoutSession } from '../domain/training/types';

/**
 * T-109 (H14 / D10): backup do corte 2.
 * Contrato do payload EM CLARO (dentro do envelope cifrado) para as tabelas cifradas novas:
 *  - `cycleEntries`  → `CycleEntry` (domínio), sem `payloadEnc`;
 *  - `weightLogs`    → `WeightLog` (domínio, com `weightGrams`), sem `weightGramsEnc`;
 *  - `energyProfiles`→ `EnergyProfile` (domínio), sem `payloadEnc`.
 * Na importação, esses campos são recifrados com a chave local do destino.
 */

const SENHA = 'senha-forte-da-Ana-123';
const SP = 'America/Sao_Paulo';
/** PBKDF2 com 600.000 iterações reais. */
const TEMPO = 30_000;

const NOTA_CICLO = 'observacao-secreta-do-ciclo';
const PESO_GRAMAS = 73_457;
const ALTURA_CM = 167;
const ANO_NASCIMENTO = 1987;

interface Aparelho {
  db: RotinaDB;
  cipher: FieldCipher;
  service: BackupService;
}

const abertos: RotinaDB[] = [];

async function novoAparelho(rotulo: string): Promise<Aparelho> {
  const db = new RotinaDB(`teste-backup-c2-${rotulo}-${crypto.randomUUID()}`);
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

/** Tabelas do corte 1 (iguais às do teste antigo), com um treino concluído. */
async function semearV1({ db, cipher }: Aparelho, p: string): Promise<void> {
  await db.profile.put({
    id: 'singleton',
    adultConfirmedAt: '2026-12-01T10:00:00.000Z',
    adultNoticeVersion: 'v1',
    timeZoneId: SP,
    showReminderDetails: false,
    cycleEnabled: true,
    energyEnabled: true,
  });
  await db.recurrencePlans.put({ id: `${p}-rp-agua`, moduleType: 'water', rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true });
  await db.waterSettings.put({ id: 'singleton', recurrencePlanId: `${p}-rp-agua`, suggestedAmountMl: 250, quickAmountsMl: [150, 250] });
  await db.waterLogs.put({ id: `${p}-w1`, amountMl: 250, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: SP, source: 'manual' });
  await db.medicationPlans.put({ id: `${p}-m1`, revision: 1, recurrencePlanId: `${p}-rp-agua`, nameEnc: await cipher.encrypt('Remédio'), instructionsEnc: await cipher.encrypt('Com água') });
  await db.exercises.put({ id: `${p}-ex1`, name: 'Agachamento', instructions: '', primaryGroup: 'pernas', equipment: 'barra', trackingMode: 'weight_reps', builtIn: false });
  await db.trainingPlans.put({ id: `${p}-tp1`, name: 'AB', revision: 1, days: [{ id: 'A', label: 'A', exercises: [{ exerciseId: `${p}-ex1`, plannedSets: 3 }] }], allowedWeekdays: [1, 3, 5], isActive: true });
  await db.trainingQueue.put({ planId: `${p}-tp1`, nextDayIndex: 0, advanceCount: 0 });
  await db.workoutSessions.put({ id: `${p}-ws1`, planId: `${p}-tp1`, planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: `${p}-occ-treino-0`, status: 'completed', startedAtUtc: '2026-12-15T20:00:00.000Z', endedAtUtc: '2026-12-15T21:00:00.000Z' });
}

function cicloDe(p: string): CycleEntry {
  return {
    id: `${p}-c1`,
    entryType: 'daily_log',
    occurredOn: '2026-12-14',
    symptoms: ['cramps', 'fatigue'],
    energyLevel: 3,
    notes: NOTA_CICLO,
    createdAtUtc: '2026-12-14T12:00:00.000Z',
  };
}

function pesoDe(p: string): WeightLog {
  return { id: `${p}-p1`, weightGrams: PESO_GRAMAS, recordedAtUtc: '2026-12-15T09:00:00.000Z', localDate: '2026-12-15', timeZoneId: SP, createdAtUtc: '2026-12-15T09:00:00.000Z' };
}

function perfilEnergiaDe(p: string): EnergyProfile {
  return {
    id: `${p}-ep1`,
    effectiveFrom: '2026-12-01',
    heightCm: ALTURA_CM,
    birthYear: ANO_NASCIMENTO,
    sex: 'female',
    activityLevel: 'mostly_sitting',
    trainingIntensity: 'moderate',
    createdAtUtc: '2026-12-01T10:00:00.000Z',
  };
}

/** Um registro em cada tabela do corte 2; Ciclo, peso e medidas cifrados como nos repositórios. */
async function semearCorte2({ db, cipher }: Aparelho, p: string): Promise<void> {
  const agora = '2026-12-15T12:00:00.000Z';
  const food: Food = { id: `${p}-f1`, name: 'Arroz', baseQuantityMilli: 100_000, baseUnit: 'g', perBase: { energyMilliKcal: 130_000, proteinMg: 2_500, carbsMg: 28_000, fatMg: 300 }, revision: 1, createdAtUtc: agora, updatedAtUtc: agora };
  const meal: MealRecord = { id: `${p}-mr1`, mealType: 'lunch', occurredAtUtc: agora, localDate: '2026-12-15', timeZoneId: SP, createdAtUtc: agora };
  const item: MealItem = { id: `${p}-mi1`, mealRecordId: `${p}-mr1`, foodId: `${p}-f1`, foodNameSnapshot: 'Arroz', baseQuantityMilliSnapshot: 100_000, baseUnitSnapshot: 'g', perBaseSnapshot: food.perBase, consumedQuantityMilli: 150_000, totals: { energyMilliKcal: 195_000, proteinMg: 3_750, carbsMg: 42_000, fatMg: 450 } };
  const template: MealTemplate = { id: `${p}-mt1`, name: 'Almoço', mealType: 'lunch', items: [{ foodId: `${p}-f1`, foodNameSnapshot: 'Arroz', baseQuantityMilliSnapshot: 100_000, baseUnitSnapshot: 'g', perBaseSnapshot: food.perBase, defaultQuantityMilli: 150_000 }], createdAtUtc: agora, updatedAtUtc: agora };
  const goals: DietGoals = { id: 'current', dailyEnergyKcal: 2_000, updatedAtUtc: agora };
  const focusPlan: FocusPlan = { id: `${p}-fp1`, name: 'Estudo', targetDurationSeconds: 1_500, weekdays: [1, 2, 3], revision: 1, createdAtUtc: agora, updatedAtUtc: agora };
  const focusSession: FocusSessionRecord = { id: `${p}-fs1`, planId: `${p}-fp1`, activityNameSnapshot: 'Estudo', targetDurationSecondsSnapshot: 1_500, planRevisionSnapshot: 1, startedAtUtc: '2026-12-15T13:00:00.000Z', status: 'completed', pauses: [], endedAtUtc: '2026-12-15T13:25:00.000Z', endConfirmationSource: 'normal', validSeconds: 1_500, localDate: '2026-12-15', timeZoneId: SP };
  const consents: ConsentRecord[] = [
    { id: `${p}-cs-ciclo`, scope: 'cycle', policyVersion: 'ciclo-consentimento@1', grantedAtUtc: agora },
    { id: `${p}-cs-energia`, scope: 'energy', policyVersion: 'balanco-consentimento@1', grantedAtUtc: agora },
  ];
  const xp: XpEntry = { id: `${p}-xp1`, rewardKey: trainingRewardKey(`${p}-occ-treino-0`), awardKey: trainingRewardKey(`${p}-occ-treino-0`), entryType: 'award', module: 'training', activityRefId: `${p}-tp1`, sourceRef: `${p}-ws1`, localDate: '2026-12-15', xpAmount: TRAINING_COMPLETED_XP, ruleId: XP_RULES_VERSION, createdAtUtc: agora };
  const ciclo = cicloDe(p);
  const { id: cId, createdAtUtc: cCriado, ...cicloPayload } = ciclo;
  const cycleRecord: CycleEntryRecord = { id: cId, createdAtUtc: cCriado, payloadEnc: await sealJson(cipher, cicloPayload) };
  const { weightGrams, ...pesoResto } = pesoDe(p);
  const weightRecord: WeightLogRecord = { ...pesoResto, weightGramsEnc: await sealJson(cipher, weightGrams) };
  const { id: eId, effectiveFrom, createdAtUtc: eCriado, ...perfilPayload } = perfilEnergiaDe(p);
  const profileRecord: EnergyProfileRecord = { id: eId, effectiveFrom, createdAtUtc: eCriado, payloadEnc: await sealJson(cipher, perfilPayload) };
  const nutritionDay: NutritionDayRecord = { localDate: '2026-12-15', complete: true, markedAtUtc: agora };

  await db.foods.put(food);
  await db.mealRecords.put(meal);
  await db.mealItems.put(item);
  await db.mealTemplates.put(template);
  await db.dietGoals.put(goals);
  await db.focusPlans.put(focusPlan);
  await db.focusSessions.put(focusSession);
  await db.cycleEntries.put(cycleRecord);
  await db.consentRecords.bulkPut(consents);
  await db.xpLedger.put(xp);
  await db.weightLogs.put(weightRecord);
  await db.energyProfiles.put(profileRecord);
  await db.nutritionDays.put(nutritionDay);
}

async function fotografar(db: RotinaDB): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const tabela of [...USER_DATA_TABLES, 'keys'] as const) foto[tabela] = await db.table(tabela).toArray();
  return foto;
}

async function arquivoDe(payload: unknown): Promise<string> {
  return JSON.stringify(await encryptBackup(payload as BackupPayload, SENHA));
}

async function esperarBackupError(promessa: Promise<unknown>, reason: BackupErrorReason): Promise<void> {
  const erro: unknown = await promessa.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(BackupError);
  expect((erro as BackupError).reason).toBe(reason);
}

const SESSAO_CONCLUIDA: WorkoutSession = { id: 'b-ws1', planId: 'b-tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'b-occ-1', status: 'completed', startedAtUtc: '2026-12-10T20:00:00.000Z', endedAtUtc: '2026-12-10T21:00:00.000Z' };
const SESSAO_EM_ANDAMENTO: WorkoutSession = { id: 'b-ws2', planId: 'b-tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'b-occ-2', status: 'in_progress', startedAtUtc: '2026-12-12T20:00:00.000Z' };
const SESSAO_PULADA: WorkoutSession = { id: 'b-ws3', planId: 'b-tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'b-occ-3', status: 'skipped', startedAtUtc: '2026-12-11T20:00:00.000Z', endedAtUtc: '2026-12-11T20:00:00.000Z' };

/** Backup do corte 1: exatamente as 12 tabelas v1 (sem nenhuma do corte 2). */
function payloadAntigo(): BackupPayload {
  const tables: Record<string, unknown[]> = {};
  for (const t of BACKUP_V1_TABLES) tables[t] = [];
  tables.waterLogs = [{ id: 'b-w1', amountMl: 500, occurredAtUtc: '2026-12-10T10:00:00.000Z', timeZoneId: SP, source: 'manual' }];
  tables.trainingPlans = [{ id: 'b-tp1', name: 'AB', revision: 1, days: [{ id: 'A', label: 'A', exercises: [] }], allowedWeekdays: [1, 3, 5], isActive: true }];
  tables.workoutSessions = [SESSAO_CONCLUIDA, SESSAO_EM_ANDAMENTO, SESSAO_PULADA];
  return { schemaVersion: 1, exportedAtUtc: '2026-11-30T11:00:00.000Z', tables };
}

/** Backup do corte 2 montado à mão: todas as USER_DATA_TABLES (as cifradas em claro). */
function payloadCompleto(): BackupPayload {
  const tables: Record<string, unknown[]> = {};
  for (const t of USER_DATA_TABLES) tables[t] = [];
  tables.waterLogs = [{ id: 'n-w1', amountMl: 300, occurredAtUtc: '2026-12-10T10:00:00.000Z', timeZoneId: SP, source: 'manual' }];
  tables.workoutSessions = [SESSAO_CONCLUIDA];
  tables.nutritionDays = [{ localDate: '2026-12-10', complete: true, markedAtUtc: '2026-12-10T22:00:00.000Z' }];
  return { schemaVersion: 1, exportedAtUtc: '2026-12-16T11:00:00.000Z', tables };
}

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

describe('BackupService.exportFile (corte 2)', () => {
  let origem: Aparelho;

  beforeEach(async () => {
    origem = await novoAparelho('origem');
    await semearV1(origem, 'o');
    await semearCorte2(origem, 'o');
  });

  it('o payload tem as tabelas v1 e todas as do corte 2 (inclusive nutritionDays), cada uma com todas as linhas', { timeout: TEMPO }, async () => {
    const payload = await decryptBackup(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    expect(Object.keys(payload.tables).sort()).toEqual([...BACKUP_V1_TABLES, ...CUT2_TABLES].sort());
    expect(payload.tables).toHaveProperty('nutritionDays');
    for (const t of CUT2_TABLES) expect(payload.tables[t], t).toHaveLength(1 + (t === 'consentRecords' ? 1 : 0));
  });

  it('as tabelas em claro do corte 2 saem iguais ao banco', { timeout: TEMPO }, async () => {
    const payload = await decryptBackup(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    for (const t of ['foods', 'mealRecords', 'mealItems', 'mealTemplates', 'dietGoals', 'focusPlans', 'focusSessions', 'consentRecords', 'xpLedger', 'nutritionDays'] as const) {
      expect(payload.tables[t], t).toEqual(await origem.db.table(t).toArray());
    }
  });

  it('o registro do Ciclo vem decifrado no payload (CycleEntry), sem payloadEnc', { timeout: TEMPO }, async () => {
    const payload = await decryptBackup(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    const [ciclo] = payload.tables.cycleEntries as Record<string, unknown>[];
    expect(ciclo).not.toHaveProperty('payloadEnc');
    expect(ciclo).toEqual(cicloDe('o'));
  });

  it('o peso vem decifrado no payload (WeightLog com weightGrams), sem weightGramsEnc', { timeout: TEMPO }, async () => {
    const payload = await decryptBackup(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    const [peso] = payload.tables.weightLogs as Record<string, unknown>[];
    expect(peso).not.toHaveProperty('weightGramsEnc');
    expect(peso).toEqual(pesoDe('o'));
  });

  it('o perfil de energia vem decifrado no payload (EnergyProfile), sem payloadEnc', { timeout: TEMPO }, async () => {
    const payload = await decryptBackup(await (await origem.service.exportFile(SENHA)).text(), SENHA);

    const [perfil] = payload.tables.energyProfiles as Record<string, unknown>[];
    expect(perfil).not.toHaveProperty('payloadEnc');
    expect(perfil).toEqual(perfilEnergiaDe('o'));
  });

  it('Ciclo, peso e medidas não aparecem em claro no arquivo final', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    expect(texto).not.toContain(NOTA_CICLO);
    expect(texto).not.toContain('cramps');
    expect(texto).not.toContain('weightGrams');
    expect(texto).not.toContain(String(PESO_GRAMAS));
    expect(texto).not.toContain('heightCm');
    expect(texto).not.toContain(String(ANO_NASCIMENTO));
  });

  it('exportar não altera o banco (os registros cifrados continuam cifrados)', { timeout: TEMPO }, async () => {
    const antes = await fotografar(origem.db);

    await origem.service.exportFile(SENHA);

    expect(await fotografar(origem.db)).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Importar um backup do corte 2 em outro aparelho
// ---------------------------------------------------------------------------

describe('BackupService.importFile (corte 2): outro banco, outra chave', () => {
  let origem: Aparelho;
  let destino: Aparelho;

  beforeEach(async () => {
    origem = await novoAparelho('origem');
    destino = await novoAparelho('destino');
    await semearV1(origem, 'o');
    await semearCorte2(origem, 'o');
    await semearV1(destino, 'd');
    await semearCorte2(destino, 'd');
  });

  async function exportarEImportar(): Promise<void> {
    const texto = await (await origem.service.exportFile(SENHA)).text();
    await destino.service.importFile(texto, SENHA);
  }

  it('importa sem erro e substitui as tabelas do corte 2 do destino pelas do backup', { timeout: TEMPO }, async () => {
    await expect(exportarEImportar()).resolves.toBeUndefined();

    for (const t of CUT2_TABLES) {
      const chaves = (await destino.db.table(t).toCollection().primaryKeys()).map(String).sort();
      const esperadas = (await origem.db.table(t).toCollection().primaryKeys()).map(String).sort();
      expect(chaves, t).toEqual(esperadas);
    }
    expect(await destino.db.cycleEntries.get('d-c1')).toBeUndefined();
  });

  it('o Ciclo é recifrado com a chave do destino e volta igual', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    const registro = await destino.db.cycleEntries.get('o-c1');
    if (!registro) throw new Error('ciclo não importado');
    expect(Object.keys(registro).sort()).toEqual(['createdAtUtc', 'id', 'payloadEnc']);
    const { id: _id, createdAtUtc: _c, ...esperado } = cicloDe('o');
    await expect(openJson(destino.cipher, registro.payloadEnc)).resolves.toEqual(esperado);
    await expect(origem.cipher.decrypt(registro.payloadEnc)).rejects.toThrow();
  });

  it('o repositório do Ciclo no destino lê os mesmos registros da origem', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    const repo = new CycleRepository(destino.db, destino.cipher, new ConsentRepository(destino.db));
    await expect(repo.list()).resolves.toEqual([cicloDe('o')]);
  });

  it('o peso é recifrado com a chave do destino e volta igual', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    const registro = await destino.db.weightLogs.get('o-p1');
    if (!registro) throw new Error('peso não importado');
    expect(registro).not.toHaveProperty('weightGrams');
    const { weightGrams, ...resto } = pesoDe('o');
    expect(registro).toMatchObject(resto);
    await expect(openJson(destino.cipher, registro.weightGramsEnc)).resolves.toBe(weightGrams);
    await expect(origem.cipher.decrypt(registro.weightGramsEnc)).rejects.toThrow();
  });

  it('o perfil de energia é recifrado com a chave do destino e volta igual', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    const registro = await destino.db.energyProfiles.get('o-ep1');
    if (!registro) throw new Error('perfil de energia não importado');
    expect(Object.keys(registro).sort()).toEqual(['createdAtUtc', 'effectiveFrom', 'id', 'payloadEnc']);
    const { id: _id, effectiveFrom: _e, createdAtUtc: _c, ...esperado } = perfilEnergiaDe('o');
    await expect(openJson(destino.cipher, registro.payloadEnc)).resolves.toEqual(esperado);
    await expect(origem.cipher.decrypt(registro.payloadEnc)).rejects.toThrow();
  });

  it('as tabelas em claro do corte 2 chegam iguais às da origem', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    for (const t of ['foods', 'mealRecords', 'mealItems', 'mealTemplates', 'dietGoals', 'focusPlans', 'focusSessions', 'consentRecords', 'xpLedger', 'nutritionDays'] as const) {
      expect(await destino.db.table(t).toArray(), t).toEqual(await origem.db.table(t).toArray());
    }
  });

  it('backup do corte 2 (com xpLedger) não roda o XP retroativo: o ledger é o da origem', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    expect(await destino.db.xpLedger.toArray()).toEqual(await origem.db.xpLedger.toArray());
  });

  it('o perfil (com os flags dos módulos opcionais) chega igual ao da origem', { timeout: TEMPO }, async () => {
    await exportarEImportar();

    expect(await destino.db.profile.get('singleton')).toEqual(await origem.db.profile.get('singleton'));
  });

  it('mantém a chave local do destino intacta', { timeout: TEMPO }, async () => {
    const chaveAntes = await destino.db.keys.toArray();

    await exportarEImportar();

    expect(await destino.db.keys.toArray()).toEqual(chaveAntes);
  });
});

// ---------------------------------------------------------------------------
// Backup antigo (corte 1)
// ---------------------------------------------------------------------------

describe('BackupService.importFile: backup antigo (só tabelas v1)', () => {
  let destino: Aparelho;

  beforeEach(async () => {
    destino = await novoAparelho('destino');
    await semearV1(destino, 'd');
    await semearCorte2(destino, 'd');
  });

  it('importa sem erro e grava os dados v1 do backup', { timeout: TEMPO }, async () => {
    await expect(destino.service.importFile(await arquivoDe(payloadAntigo()), SENHA)).resolves.toBeUndefined();

    expect(await destino.db.waterLogs.toArray()).toEqual(payloadAntigo().tables.waterLogs);
    expect((await destino.db.workoutSessions.toCollection().primaryKeys()).sort()).toEqual(['b-ws1', 'b-ws2', 'b-ws3']);
  });

  it('as tabelas do corte 2 ficam vazias (exceto o XP retroativo): nada do destino sobra', { timeout: TEMPO }, async () => {
    await expect(destino.service.importFile(await arquivoDe(payloadAntigo()), SENHA)).resolves.toBeUndefined();

    for (const t of CUT2_TABLES) {
      if (t === 'xpLedger') continue;
      expect(await destino.db.table(t).count(), t).toBe(0);
    }
    expect(await destino.db.xpLedger.get('d-xp1')).toBeUndefined();
  });

  it('cria o XP retroativo (40 XP) só para o treino concluído do backup', { timeout: TEMPO }, async () => {
    await expect(destino.service.importFile(await arquivoDe(payloadAntigo()), SENHA)).resolves.toBeUndefined();

    const ledger = await destino.db.xpLedger.toArray();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      rewardKey: trainingRewardKey('b-occ-1'),
      awardKey: trainingRewardKey('b-occ-1'),
      entryType: 'award',
      module: 'training',
      activityRefId: 'b-tp1',
      sourceRef: 'b-ws1',
      xpAmount: TRAINING_COMPLETED_XP,
      ruleId: XP_RULES_VERSION,
    });
  });

  it('o XP retroativo roda na mesma transação: falha ao gravá-lo desfaz a importação inteira', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const texto = await arquivoDe(payloadAntigo());
    let falhou = false;
    destino.db.xpLedger.hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada no XP retroativo');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('backup antigo sem uma tabela v1 continua rejeitado com invalid_format', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const payload = payloadAntigo();
    delete payload.tables.waterLogs;

    await esperarBackupError(destino.service.importFile(await arquivoDe(payload), SENHA), 'invalid_format');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('backup antigo com tabela desconhecida continua rejeitado antes da transação', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const payload = payloadAntigo();
    payload.tables.tabelaIntrusa = [{ id: 'x' }];
    const texto = await arquivoDe(payload);
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('backup antigo com a tabela keys continua rejeitado antes da transação', { timeout: TEMPO }, async () => {
    const antes = await fotografar(destino.db);
    const payload = payloadAntigo();
    payload.tables.keys = [{ id: 'field-key', key: 'falsa' }];
    const texto = await arquivoDe(payload);
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Backup do corte 2 montado à mão: validação e rollback
// ---------------------------------------------------------------------------

describe('BackupService.importFile (corte 2): validação e rollback', () => {
  let destino: Aparelho;
  let antes: Record<string, unknown[]>;

  beforeEach(async () => {
    destino = await novoAparelho('destino');
    await semearV1(destino, 'd');
    await semearCorte2(destino, 'd');
    antes = await fotografar(destino.db);
  });

  it('backup do corte 2 com xpLedger vazio não cria XP retroativo', { timeout: TEMPO }, async () => {
    await destino.service.importFile(await arquivoDe(payloadCompleto()), SENHA);

    expect(await destino.db.workoutSessions.get('b-ws1')).toEqual(SESSAO_CONCLUIDA);
    expect(await destino.db.xpLedger.count()).toBe(0);
    expect(await destino.db.nutritionDays.toArray()).toEqual(payloadCompleto().tables.nutritionDays);
  });

  it('falha injetada numa tabela nova (nutritionDays) desfaz tudo', { timeout: TEMPO }, async () => {
    const texto = await arquivoDe(payloadCompleto());
    let falhou = false;
    destino.db.nutritionDays.hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('falha injetada numa tabela nova cifrada (cycleEntries) desfaz tudo', { timeout: TEMPO }, async () => {
    const payload = payloadCompleto();
    payload.tables.cycleEntries = [cicloDe('n')];
    const texto = await arquivoDe(payload);
    let falhou = false;
    destino.db.cycleEntries.hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('tabela desconhecida junto das do corte 2 continua rejeitada antes da transação', { timeout: TEMPO }, async () => {
    const payload = payloadCompleto();
    payload.tables.energyEstimates = [{ id: 'x' }];
    const texto = await arquivoDe(payload);
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('a tabela keys junto das do corte 2 continua rejeitada', { timeout: TEMPO }, async () => {
    const payload = payloadCompleto();
    payload.tables.keys = [{ id: 'field-key', key: 'falsa' }];

    await esperarBackupError(destino.service.importFile(await arquivoDe(payload), SENHA), 'invalid_format');

    expect(await fotografar(destino.db)).toEqual(antes);
  });
});
