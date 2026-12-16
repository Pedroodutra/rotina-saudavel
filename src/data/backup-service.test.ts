import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RotinaDB, USER_DATA_TABLES } from './db';
import { FieldCipher } from './field-cipher';
import { BackupService } from './backup-service';
import {
  BACKUP_FORMAT,
  BackupError,
  decryptBackup,
  encryptBackup,
  type BackupErrorReason,
  type BackupPayload,
} from '../domain/backup';

// ---------------------------------------------------------------------------
// Utilitários de teste
// ---------------------------------------------------------------------------

const SENHA = 'senha-forte-da-Ana-123';
const SENHA_ERRADA = 'senha-errada-456';
const SP = 'America/Sao_Paulo';
/** PBKDF2 com 600.000 iterações reais (o serviço não permite injetar `subtle`). */
const TEMPO = 30_000;

const NOME_REMEDIO = 'Losartana Potássica 50mg';
const INSTRUCAO_REMEDIO = 'Tomar em jejum com um copo de água';

interface Aparelho {
  db: RotinaDB;
  cipher: FieldCipher;
  service: BackupService;
}

const abertos: RotinaDB[] = [];

async function novoAparelho(rotulo: string): Promise<Aparelho> {
  // Nome único por aparelho: cada um tem o próprio banco e a própria chave local.
  const db = new RotinaDB(`teste-backup-${rotulo}-${crypto.randomUUID()}`);
  abertos.push(db);
  const cipher = new FieldCipher(db);
  await cipher.init();
  return { db, cipher, service: new BackupService(db, cipher) };
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (abertos.length > 0) await abertos.pop()?.delete();
});

/** Preenche todas as USER_DATA_TABLES com um registro (medicamentos cifrados pela chave local). */
async function semear({ db, cipher }: Aparelho, prefixo: string, nome = NOME_REMEDIO, instrucao = INSTRUCAO_REMEDIO) {
  await db.profile.put({
    id: 'singleton',
    adultConfirmedAt: '2026-12-01T10:00:00.000Z',
    adultNoticeVersion: 'v1',
    timeZoneId: SP,
    showReminderDetails: false,
  });
  await db.recurrencePlans.bulkPut([
    { id: `${prefixo}-rp-agua`, moduleType: 'water', rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
    { id: `${prefixo}-rp-med`, moduleType: 'medication', rule: { type: 'daily', times: ['08:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  ]);
  await db.waterSettings.put({ id: 'singleton', recurrencePlanId: `${prefixo}-rp-agua`, suggestedAmountMl: 250, quickAmountsMl: [150, 250] });
  await db.waterLogs.put({ id: `${prefixo}-w1`, amountMl: 250, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: SP, source: 'manual' });
  await db.medicationPlans.put({
    id: `${prefixo}-m1`,
    revision: 1,
    recurrencePlanId: `${prefixo}-rp-med`,
    nameEnc: await cipher.encrypt(nome),
    instructionsEnc: await cipher.encrypt(instrucao),
  });
  await db.medicationLogs.put({
    id: `${prefixo}-ml1`,
    medicationPlanId: `${prefixo}-m1`,
    occurrenceKey: `${prefixo}-occ-med-1`,
    status: 'taken',
    scheduledAtSnapshot: '2026-12-16T11:00:00.000Z',
    planRevisionSnapshot: 1,
    recordedAtUtc: '2026-12-16T11:05:00.000Z',
    nameSnapshotEnc: await cipher.encrypt(nome),
    instructionsSnapshotEnc: await cipher.encrypt(instrucao),
  });
  await db.exercises.put({ id: `${prefixo}-ex1`, name: 'Agachamento', instructions: '', primaryGroup: 'pernas', equipment: 'barra', trackingMode: 'weight_reps', builtIn: false });
  await db.trainingPlans.put({ id: `${prefixo}-tp1`, name: 'AB', revision: 1, days: [{ id: 'A', label: 'A', exercises: [{ exerciseId: `${prefixo}-ex1`, plannedSets: 3 }] }], allowedWeekdays: [1, 3, 5], isActive: true });
  await db.trainingQueue.put({ planId: `${prefixo}-tp1`, nextDayIndex: 0, advanceCount: 0 });
  await db.workoutSessions.put({ id: `${prefixo}-ws1`, planId: `${prefixo}-tp1`, planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: `${prefixo}-occ-treino-0`, status: 'completed', startedAtUtc: '2026-12-15T20:00:00.000Z', endedAtUtc: '2026-12-15T21:00:00.000Z' });
  await db.setLogs.put({ id: `${prefixo}-s1`, sessionId: `${prefixo}-ws1`, exerciseId: `${prefixo}-ex1`, exerciseNameSnapshot: 'Agachamento', trackingModeSnapshot: 'weight_reps', setIndex: 0, loadGrams: 60_000, reps: 8, isWarmup: false, loggedAtUtc: '2026-12-15T20:10:00.000Z' });
  await db.restTimers.put({ id: `${prefixo}-rt1`, sessionId: `${prefixo}-ws1`, status: 'completed', startedAtUtc: '2026-12-15T20:10:00.000Z', endsAtUtc: '2026-12-15T20:12:00.000Z' });
}

/** Cópia de todas as tabelas (inclui `keys`) para comparar "antes" e "depois". */
async function fotografar(db: RotinaDB): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const tabela of [...USER_DATA_TABLES, 'keys'] as const) {
    foto[tabela] = await db.table(tabela).toArray();
  }
  return foto;
}

/** Payload em claro, no formato que o export produz (campos de medicamento decifrados). */
function payloadValido(): BackupPayload {
  const tables: Record<string, unknown[]> = {};
  for (const t of USER_DATA_TABLES) tables[t] = [];
  tables.waterLogs = [{ id: 'importado-w1', amountMl: 500, occurredAtUtc: '2026-12-10T10:00:00.000Z', timeZoneId: SP, source: 'manual' }];
  tables.restTimers = [{ id: 'importado-rt1', sessionId: 'x', status: 'completed', startedAtUtc: '2026-12-10T10:00:00.000Z', endsAtUtc: '2026-12-10T10:02:00.000Z' }];
  return { schemaVersion: 1, exportedAtUtc: '2026-12-16T11:00:00.000Z', tables };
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

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

describe('BackupService.exportFile', () => {
  let origem: Aparelho;

  beforeEach(async () => {
    origem = await novoAparelho('origem');
    await semear(origem, 'o');
  });

  it('devolve um File application/json com o envelope cifrado do app', { timeout: TEMPO }, async () => {
    const arquivo = await origem.service.exportFile(SENHA);

    expect(arquivo).toBeInstanceOf(File);
    expect(arquivo.type).toBe('application/json');
    const envelope = JSON.parse(await arquivo.text()) as { format: string };
    expect(envelope.format).toBe(BACKUP_FORMAT);
  });

  it('o payload contém exatamente as USER_DATA_TABLES (sem a tabela keys)', { timeout: TEMPO }, async () => {
    const arquivo = await origem.service.exportFile(SENHA);
    const payload = await decryptBackup(await arquivo.text(), SENHA);

    expect(Object.keys(payload.tables).sort()).toEqual([...USER_DATA_TABLES].sort());
    // A semente grava 2 recurrencePlans (água e medicamento): comparar com a contagem da origem.
    for (const t of USER_DATA_TABLES) expect(payload.tables[t]).toHaveLength(await origem.db.table(t).count());
  });

  it('dentro do payload os campos de medicamento vêm decifrados, sem os campos *Enc', { timeout: TEMPO }, async () => {
    const arquivo = await origem.service.exportFile(SENHA);
    const payload = await decryptBackup(await arquivo.text(), SENHA);

    const [plano] = payload.tables.medicationPlans as Record<string, unknown>[];
    expect(plano).toMatchObject({ id: 'o-m1', name: NOME_REMEDIO, instructions: INSTRUCAO_REMEDIO });
    expect(plano).not.toHaveProperty('nameEnc');
    expect(plano).not.toHaveProperty('instructionsEnc');

    const [registro] = payload.tables.medicationLogs as Record<string, unknown>[];
    expect(registro).toMatchObject({ id: 'o-ml1', nameSnapshot: NOME_REMEDIO, instructionsSnapshot: INSTRUCAO_REMEDIO });
    expect(registro).not.toHaveProperty('nameSnapshotEnc');
    expect(registro).not.toHaveProperty('instructionsSnapshotEnc');
  });

  it('o texto do medicamento não aparece no arquivo final', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    expect(texto).not.toContain('Losartana');
    expect(texto).not.toContain('jejum');
  });

  it('exportar não altera o banco', { timeout: TEMPO }, async () => {
    const antes = await fotografar(origem.db);

    await origem.service.exportFile(SENHA);

    expect(await fotografar(origem.db)).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Importar: caminho feliz
// ---------------------------------------------------------------------------

describe('BackupService.importFile: importação válida', () => {
  let origem: Aparelho;
  let destino: Aparelho;

  beforeEach(async () => {
    origem = await novoAparelho('origem');
    destino = await novoAparelho('destino');
    await semear(origem, 'o');
    await semear(destino, 'd', 'Remédio antigo do destino', 'instrução antiga');
  });

  it('substitui todos os dados do destino pelos do backup', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    await destino.service.importFile(texto, SENHA);

    for (const t of USER_DATA_TABLES) {
      const chaves = (await destino.db.table(t).toCollection().primaryKeys()).map(String);
      const esperadas = (await origem.db.table(t).toCollection().primaryKeys()).map(String);
      expect(chaves.sort(), t).toEqual(esperadas.sort());
    }
    expect(await destino.db.waterLogs.get('d-w1')).toBeUndefined();
  });

  it('recifra os medicamentos com a chave local do destino', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    await destino.service.importFile(texto, SENHA);

    const plano = await destino.db.medicationPlans.get('o-m1');
    const registro = await destino.db.medicationLogs.get('o-ml1');
    if (!plano || !registro) throw new Error('medicamento não importado');
    expect(plano).not.toHaveProperty('name');
    expect(registro).not.toHaveProperty('nameSnapshot');
    expect(await destino.cipher.decrypt(plano.nameEnc)).toBe(NOME_REMEDIO);
    expect(await destino.cipher.decrypt(plano.instructionsEnc)).toBe(INSTRUCAO_REMEDIO);
    expect(await destino.cipher.decrypt(registro.nameSnapshotEnc)).toBe(NOME_REMEDIO);
    expect(await destino.cipher.decrypt(registro.instructionsSnapshotEnc)).toBe(INSTRUCAO_REMEDIO);
  });

  it('os campos importados não abrem com a chave do aparelho de origem', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    await destino.service.importFile(texto, SENHA);

    const plano = await destino.db.medicationPlans.get('o-m1');
    if (!plano) throw new Error('medicamento não importado');
    await expect(origem.cipher.decrypt(plano.nameEnc)).rejects.toThrow();
  });

  it('mantém a chave local do destino intacta', { timeout: TEMPO }, async () => {
    const chaveAntes = await destino.db.keys.toArray();
    const texto = await (await origem.service.exportFile(SENHA)).text();

    await destino.service.importFile(texto, SENHA);

    expect(await destino.db.keys.toArray()).toEqual(chaveAntes);
  });

  it('os demais campos chegam iguais aos da origem', { timeout: TEMPO }, async () => {
    const texto = await (await origem.service.exportFile(SENHA)).text();

    await destino.service.importFile(texto, SENHA);

    expect(await destino.db.setLogs.get('o-s1')).toEqual(await origem.db.setLogs.get('o-s1'));
    expect(await destino.db.trainingQueue.get('o-tp1')).toEqual(await origem.db.trainingQueue.get('o-tp1'));
    expect(await destino.db.profile.get('singleton')).toEqual(await origem.db.profile.get('singleton'));
  });
});

// ---------------------------------------------------------------------------
// Importar: falhas não alteram nada
// ---------------------------------------------------------------------------

describe('BackupService.importFile: falhas não deixam estado parcial', () => {
  let destino: Aparelho;
  let antes: Record<string, unknown[]>;

  beforeEach(async () => {
    destino = await novoAparelho('destino');
    await semear(destino, 'd');
    antes = await fotografar(destino.db);
  });

  it('falha injetada no meio da gravação desfaz tudo (dados anteriores intactos)', { timeout: TEMPO }, async () => {
    const texto = await arquivoDe(payloadValido());
    let falhou = false;
    // restTimers é a última tabela de USER_DATA_TABLES: as anteriores já foram limpas/gravadas.
    destino.db.restTimers.hook('creating', () => {
      falhou = true;
      throw new Error('falha injetada');
    });

    await expect(destino.service.importFile(texto, SENHA)).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('senha errada lança BackupError wrong_password_or_tampered', { timeout: TEMPO }, async () => {
    const texto = await arquivoDe(payloadValido());

    await esperarBackupError(destino.service.importFile(texto, SENHA_ERRADA), 'wrong_password_or_tampered');
  });

  it('senha errada não altera nada', { timeout: TEMPO }, async () => {
    const texto = await arquivoDe(payloadValido());

    await esperarBackupError(destino.service.importFile(texto, SENHA_ERRADA), 'wrong_password_or_tampered');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('arquivo adulterado lança wrong_password_or_tampered e não altera nada', { timeout: TEMPO }, async () => {
    const envelope = JSON.parse(await arquivoDe(payloadValido())) as { ciphertextB64: string };
    const bytes = Uint8Array.from(atob(envelope.ciphertextB64), (c) => c.charCodeAt(0));
    const meio = Math.floor(bytes.length / 2);
    bytes[meio] = (bytes[meio] ?? 0) ^ 0x01;
    envelope.ciphertextB64 = btoa(String.fromCharCode(...bytes));

    await esperarBackupError(destino.service.importFile(JSON.stringify(envelope), SENHA), 'wrong_password_or_tampered');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('versão futura lança future_version e não altera nada', { timeout: TEMPO }, async () => {
    const envelope = JSON.parse(await arquivoDe(payloadValido())) as { version: number };
    envelope.version = 99;

    await esperarBackupError(destino.service.importFile(JSON.stringify(envelope), SENHA), 'future_version');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('arquivo que não é backup lança invalid_format e não altera nada', async () => {
    await esperarBackupError(destino.service.importFile('{"oi": 1}', SENHA), 'invalid_format');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('payload decifrado sem tables é rejeitado com invalid_format antes da transação', { timeout: TEMPO }, async () => {
    const texto = await arquivoDe({ schemaVersion: 1, exportedAtUtc: '2026-12-16T11:00:00.000Z' });
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('payload com tabela desconhecida é rejeitado com invalid_format antes da transação', { timeout: TEMPO }, async () => {
    const payload = payloadValido();
    payload.tables.tabelaIntrusa = [{ id: 'x' }];
    const texto = await arquivoDe(payload);
    const transacao = vi.spyOn(destino.db, 'transaction');

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(transacao).not.toHaveBeenCalled();
    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('payload que tenta gravar na tabela keys é rejeitado com invalid_format', { timeout: TEMPO }, async () => {
    const payload = payloadValido();
    payload.tables.keys = [{ id: 'field-key', key: 'falsa' }];
    const texto = await arquivoDe(payload);

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(await fotografar(destino.db)).toEqual(antes);
  });

  it('payload com tabela que não é lista é rejeitado com invalid_format', { timeout: TEMPO }, async () => {
    const payload = payloadValido() as unknown as { tables: Record<string, unknown> };
    payload.tables.waterLogs = { id: 'nao-sou-lista' };
    const texto = await arquivoDe(payload);

    await esperarBackupError(destino.service.importFile(texto, SENHA), 'invalid_format');

    expect(await fotografar(destino.db)).toEqual(antes);
  });
});
