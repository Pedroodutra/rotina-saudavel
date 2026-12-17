import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_V1_TABLES, RotinaDB, USER_DATA_TABLES } from './db';
import { FieldCipher } from './field-cipher';
import { openJson, sealJson } from './sealed';
import { BackupService, MAX_BACKUP_FILE_CHARS } from './backup-service';
import { BackupError, encryptBackup, type BackupErrorReason, type BackupPayload } from '../domain/backup';

/**
 * Revisão T-109 (H14 / D10): o conteúdo das tabelas cifradas do corte 2 é validado
 * ANTES de qualquer transação; registro malformado ⇒ `invalid_format` e banco intacto.
 * Arquivo acima de `MAX_BACKUP_FILE_CHARS` é recusado logo no início.
 */

const SENHA = 'senha-forte-de-teste-123';
const SP = 'America/Sao_Paulo';
const TEMPO = 60_000;

type Row = Record<string, unknown>;

const abertos: RotinaDB[] = [];

async function novoAparelho(): Promise<{ db: RotinaDB; cipher: FieldCipher; service: BackupService }> {
  const db = new RotinaDB(`teste-backup-val-${crypto.randomUUID()}`);
  abertos.push(db);
  const cipher = new FieldCipher(db);
  await cipher.init();
  return { db, cipher, service: new BackupService(db, cipher) };
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (abertos.length > 0) await abertos.pop()?.delete();
});

function ciclo(over: Row = {}): Row {
  return {
    id: 'c1',
    entryType: 'daily_log',
    occurredOn: '2026-12-14',
    symptoms: ['cramps'],
    energyLevel: 3,
    notes: 'nota',
    createdAtUtc: '2026-12-14T12:00:00.000Z',
    ...over,
  };
}

function peso(over: Row = {}): Row {
  return {
    id: 'p1',
    weightGrams: 70_000,
    recordedAtUtc: '2026-12-15T09:00:00.000Z',
    localDate: '2026-12-15',
    timeZoneId: SP,
    createdAtUtc: '2026-12-15T09:00:00.000Z',
    ...over,
  };
}

function perfil(over: Row = {}): Row {
  return {
    id: 'e1',
    effectiveFrom: '2026-12-01',
    heightCm: 170,
    birthYear: 1990,
    sex: 'female',
    activityLevel: 'mostly_sitting',
    trainingIntensity: 'moderate',
    createdAtUtc: '2026-12-01T10:00:00.000Z',
    ...over,
  };
}

function payloadCom(tables: Partial<Record<'cycleEntries' | 'weightLogs' | 'energyProfiles', Row[]>>): BackupPayload {
  const all: Record<string, unknown[]> = {};
  for (const t of BACKUP_V1_TABLES) all[t] = [];
  all.cycleEntries = tables.cycleEntries ?? [ciclo()];
  all.weightLogs = tables.weightLogs ?? [peso()];
  all.energyProfiles = tables.energyProfiles ?? [perfil()];
  return { schemaVersion: 1, exportedAtUtc: '2026-12-16T10:00:00.000Z', tables: all };
}

async function arquivoDe(payload: BackupPayload): Promise<string> {
  return JSON.stringify(await encryptBackup(payload, SENHA));
}

/** Banco de destino com dados próprios, para provar que nada foi tocado. */
async function destinoComDados(): Promise<Awaited<ReturnType<typeof novoAparelho>>> {
  const aparelho = await novoAparelho();
  await aparelho.db.waterLogs.put({ id: 'w-local', amountMl: 300, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: SP, source: 'manual' });
  await aparelho.db.weightLogs.put({
    id: 'p-local',
    recordedAtUtc: '2026-12-16T09:00:00.000Z',
    localDate: '2026-12-16',
    timeZoneId: SP,
    createdAtUtc: '2026-12-16T09:00:00.000Z',
    weightGramsEnc: await sealJson(aparelho.cipher, 65_000),
  });
  return aparelho;
}

async function retrato(db: RotinaDB): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of USER_DATA_TABLES) out[t] = await db.table(t).toArray();
  return out;
}

async function esperarErro(promessa: Promise<unknown>, reason: BackupErrorReason): Promise<void> {
  const erro: unknown = await promessa.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(BackupError);
  expect((erro as BackupError).reason).toBe(reason);
}

const MALFORMADOS: Array<[string, Partial<Record<'cycleEntries' | 'weightLogs' | 'energyProfiles', Row[]>>]> = [
  ['ciclo com sintoma fora da lista', { cycleEntries: [ciclo({ symptoms: ['inventado'] })] }],
  ['ciclo com energia 7', { cycleEntries: [ciclo({ energyLevel: 7 })] }],
  ['ciclo com data inválida', { cycleEntries: [ciclo({ occurredOn: '2026-02-30' })] }],
  ['ciclo com tipo desconhecido', { cycleEntries: [ciclo({ entryType: 'ovulacao' })] }],
  ['ciclo com nota que não é texto', { cycleEntries: [ciclo({ notes: 42 })] }],
  ['ciclo sem id', { cycleEntries: [ciclo({ id: undefined })] }],
  ['peso com id numérico', { weightLogs: [peso({ id: 7 })] }],
  ['peso fracionário', { weightLogs: [peso({ weightGrams: 70_000.5 })] }],
  ['peso zero', { weightLogs: [peso({ weightGrams: 0 })] }],
  ['peso negativo', { weightLogs: [peso({ weightGrams: -10 })] }],
  ['peso como texto', { weightLogs: [peso({ weightGrams: '70000' })] }],
  ['peso com localDate inválida', { weightLogs: [peso({ localDate: '15/12/2026' })] }],
  ['peso com recordedAtUtc que não é ISO', { weightLogs: [peso({ recordedAtUtc: 'ontem' })] }],
  ['peso com campo extra em claro', { weightLogs: [peso({ nota: 'segredo em claro' })] }],
  ['perfil com effectiveFrom inválido', { energyProfiles: [perfil({ effectiveFrom: '2026-13-01' })] }],
  ['perfil com altura absurda', { energyProfiles: [perfil({ heightCm: 5_000 })] }],
  ['perfil com altura texto', { energyProfiles: [perfil({ heightCm: '170' })] }],
  ['perfil com ano fracionário', { energyProfiles: [perfil({ birthYear: 1990.5 })] }],
  ['perfil com sexo desconhecido', { energyProfiles: [perfil({ sex: 'x' })] }],
  ['perfil com nível de atividade desconhecido', { energyProfiles: [perfil({ activityLevel: 'sofa' })] }],
  ['perfil sem intensidade', { energyProfiles: [perfil({ trainingIntensity: undefined })] }],
  ['perfil com campo extra', { energyProfiles: [perfil({ peso: 70 })] }],
];

describe('BackupService.importFile — validação de conteúdo do corte 2', () => {
  it(
    'o payload de controle (todos os registros válidos) importa',
    async () => {
      const destino = await destinoComDados();
      await destino.service.importFile(await arquivoDe(payloadCom({})), SENHA);
      const [p] = await destino.db.weightLogs.toArray();
      expect(p?.id).toBe('p1');
      expect(await destino.db.cycleEntries.count()).toBe(1);
      expect(await destino.db.energyProfiles.count()).toBe(1);
    },
    TEMPO,
  );

  for (const [nome, tabelas] of MALFORMADOS) {
    it(
      `${nome} ⇒ invalid_format e banco intacto`,
      async () => {
        const destino = await destinoComDados();
        const antes = await retrato(destino.db);
        const transacao = vi.spyOn(destino.db, 'transaction');
        await esperarErro(destino.service.importFile(await arquivoDe(payloadCom(tabelas)), SENHA), 'invalid_format');
        expect(transacao).not.toHaveBeenCalled();
        expect(await retrato(destino.db)).toEqual(antes);
      },
      TEMPO,
    );
  }

  it(
    'campo extra no ciclo não vai para o blob cifrado (lista branca)',
    async () => {
      const destino = await destinoComDados();
      const payload = payloadCom({ cycleEntries: [ciclo({ intruso: 'nao-deve-ficar' })] });
      await destino.service.importFile(await arquivoDe(payload), SENHA);
      const [registro] = await destino.db.cycleEntries.toArray();
      if (!registro) throw new Error('registro do ciclo ausente');
      expect(Object.keys(registro).sort()).toEqual(['createdAtUtc', 'id', 'payloadEnc']);
      const conteudo = await openJson<Row>(destino.cipher, registro.payloadEnc);
      expect(conteudo).not.toHaveProperty('intruso');
      expect(conteudo).toEqual({
        entryType: 'daily_log',
        occurredOn: '2026-12-14',
        symptoms: ['cramps'],
        energyLevel: 3,
        notes: 'nota',
      });
    },
    TEMPO,
  );
});

describe('BackupService.importFile — limite de tamanho', () => {
  it('MAX_BACKUP_FILE_CHARS é um limite positivo da ordem de dezenas de MB', () => {
    expect(MAX_BACKUP_FILE_CHARS).toBeGreaterThanOrEqual(10 * 1024 * 1024);
    expect(MAX_BACKUP_FILE_CHARS).toBeLessThanOrEqual(100 * 1024 * 1024);
  });

  it(
    'arquivo válido acima do limite (preenchido com espaços) ⇒ invalid_format, sem derivar chave nem tocar no banco',
    async () => {
      const destino = await destinoComDados();
      const antes = await retrato(destino.db);
      const texto = await arquivoDe(payloadCom({}));
      const grande = texto + ' '.repeat(MAX_BACKUP_FILE_CHARS - texto.length + 1);
      const derivar = vi.spyOn(crypto.subtle, 'deriveKey');
      await esperarErro(destino.service.importFile(grande, SENHA), 'invalid_format');
      expect(derivar).not.toHaveBeenCalled();
      expect(await retrato(destino.db)).toEqual(antes);
    },
    TEMPO,
  );
});
