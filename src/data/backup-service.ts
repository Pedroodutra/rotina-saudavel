import {
  ALL_DATA_TABLES,
  CUT2_TABLES,
  CUT3_TABLES,
  type CycleEntryRecord,
  type DataTable,
  type EncryptedField,
  type EnergyProfileRecord,
  type MedicationLogRecord,
  type MedicationPlanRecord,
  type RotinaDB,
  type WeightLogRecord,
} from './db';
import type { FieldCipher } from './field-cipher';
import { openJson, sealJson } from './sealed';
import { backfillTrainingXp } from './xp-backfill';
import { toPayload as cyclePayload } from './repositories/cycle-repo';
import { BackupError, decryptBackup, encryptBackup, type BackupPayload } from '../domain/backup';
import { validateCycleEntry, type CycleEntry } from '../domain/cycle';
import { isIsoInstant, validateEnergyProfile, validateWeightLog, type EnergyProfile, type WeightLog } from '../domain/energy';
import type { ValidationResult } from '../domain/types';

const SCHEMA_VERSION = 1;
const FILE_TYPE = 'application/json';

/** Maior arquivo de backup aceito na importação (caracteres do texto, ~50 MB). */
export const MAX_BACKUP_FILE_CHARS = 50 * 1024 * 1024;

type Row = Record<string, unknown>;
type TableRows = Record<DataTable, Row[]>;

/**
 * Como uma tabela com campos cifrados vai para o payload em claro e volta.
 * `open` decifra com a chave local (exportar); `seal` recifra com a chave do
 * destino no mesmo formato dos repositórios (importar). Os dois usam WebCrypto:
 * sempre fora de transação Dexie.
 */
interface Codec {
  open(cipher: FieldCipher, row: Row): Promise<Row>;
  seal(cipher: FieldCipher, row: Row): Promise<Row>;
}

const CODECS: Partial<Record<DataTable, Codec>> = {
  medicationPlans: {
    async open(cipher, row) {
      const { nameEnc, instructionsEnc, ...rest } = row as unknown as MedicationPlanRecord;
      return { ...rest, name: await cipher.decrypt(nameEnc), instructions: await cipher.decrypt(instructionsEnc) };
    },
    async seal(cipher, row) {
      const { name, instructions, ...rest } = row;
      return {
        ...rest,
        nameEnc: await cipher.encrypt(requireString(name, 'medicationPlans.name')),
        instructionsEnc: await cipher.encrypt(requireString(instructions, 'medicationPlans.instructions')),
      };
    },
  },
  medicationLogs: {
    async open(cipher, row) {
      const { nameSnapshotEnc, instructionsSnapshotEnc, ...rest } = row as unknown as MedicationLogRecord;
      return {
        ...rest,
        nameSnapshot: await cipher.decrypt(nameSnapshotEnc),
        instructionsSnapshot: await cipher.decrypt(instructionsSnapshotEnc),
      };
    },
    async seal(cipher, row) {
      const { nameSnapshot, instructionsSnapshot, ...rest } = row;
      return {
        ...rest,
        nameSnapshotEnc: await cipher.encrypt(requireString(nameSnapshot, 'medicationLogs.nameSnapshot')),
        instructionsSnapshotEnc: await cipher.encrypt(
          requireString(instructionsSnapshot, 'medicationLogs.instructionsSnapshot'),
        ),
      };
    },
  },
  /** `CycleEntry` em claro ⇄ `{ id, createdAtUtc, payloadEnc }` (como o CycleRepository). */
  cycleEntries: {
    async open(cipher, row) {
      const { id, createdAtUtc, payloadEnc } = row as unknown as CycleEntryRecord;
      return { id, ...(await openRecord(cipher, payloadEnc)), createdAtUtc };
    },
    async seal(cipher, row) {
      const { id, createdAtUtc, ...payload } = row;
      const record: CycleEntryRecord = {
        id: requireString(id, 'cycleEntries.id'),
        createdAtUtc: requireString(createdAtUtc, 'cycleEntries.createdAtUtc'),
        payloadEnc: await sealJson(cipher, payload),
      };
      return { ...record };
    },
  },
  /** `WeightLog` em claro ⇄ `weightGramsEnc` com o número em JSON (como o EnergyRepository). */
  weightLogs: {
    async open(cipher, row) {
      const { weightGramsEnc, ...rest } = row as unknown as WeightLogRecord;
      return { ...rest, weightGrams: await openJson<number>(cipher, weightGramsEnc) };
    },
    async seal(cipher, row) {
      const { weightGrams, ...rest } = row;
      if (typeof weightGrams !== 'number' || !Number.isFinite(weightGrams)) {
        throw invalid('Campo weightLogs.weightGrams ausente ou inválido no backup.');
      }
      return { ...rest, weightGramsEnc: await sealJson(cipher, weightGrams) };
    },
  },
  /** `EnergyProfile` em claro ⇄ `{ id, effectiveFrom, createdAtUtc, payloadEnc }`. */
  energyProfiles: {
    async open(cipher, row) {
      const { id, effectiveFrom, createdAtUtc, payloadEnc } = row as unknown as EnergyProfileRecord;
      return { id, effectiveFrom, ...(await openRecord(cipher, payloadEnc)), createdAtUtc };
    },
    async seal(cipher, row) {
      const { id, effectiveFrom, createdAtUtc, ...payload } = row;
      const record: EnergyProfileRecord = {
        id: requireString(id, 'energyProfiles.id'),
        effectiveFrom: requireString(effectiveFrom, 'energyProfiles.effectiveFrom'),
        createdAtUtc: requireString(createdAtUtc, 'energyProfiles.createdAtUtc'),
        payloadEnc: await sealJson(cipher, payload),
      };
      return { ...record };
    },
  },
};

/**
 * Exporta/importa todas as tabelas de ALL_DATA_TABLES (formato v1, D10).
 * Exportar: lê tudo, decifra os campos sensíveis (a chave local não sai do
 * aparelho), monta BackupPayload e chama `encryptBackup`. Uma tabela do corte 3
 * só entra no payload quando tem registros (D3-10 do corte 3).
 * Importar: `decryptBackup` e validação primeiro (sem tocar no banco): as
 * tabelas v1 são obrigatórias, as dos cortes 2 e 3 opcionais (ausentes = vazias).
 * Depois recifra com a chave local, ainda fora da transação (aguardar
 * WebCrypto dentro de uma transação Dexie a encerraria). Só então, numa única
 * transação 'rw' sobre todas as tabelas, limpa e regrava; backup sem
 * `xpLedger` é do corte 1 e ganha o XP retroativo na mesma transação.
 * Qualquer erro ⇒ rollback automático. A tabela `keys` nunca é tocada.
 */
export class BackupService {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
  ) {}

  /** Devolve o arquivo pronto para o Compartilhar (`application/json`). */
  async exportFile(password: string): Promise<File> {
    const stored = await this.readAll();
    const mapped = await this.mapTables(stored, 'open');
    const cut3 = new Set<string>(CUT3_TABLES);
    // Tabela do corte 3 vazia fica de fora do payload (os backups antigos têm o conjunto exato).
    const tables = Object.fromEntries(Object.entries(mapped).filter(([t, rows]) => !cut3.has(t) || rows.length > 0));
    const exportedAtUtc = new Date().toISOString();
    const payload: BackupPayload = { schemaVersion: SCHEMA_VERSION, exportedAtUtc, tables };
    const envelope = await encryptBackup(payload, password);
    const stamp = exportedAtUtc.slice(0, 10);
    return new File([JSON.stringify(envelope)], `rotina-saudavel-backup-${stamp}.json`, { type: FILE_TYPE });
  }

  async importFile(fileText: string, password: string): Promise<void> {
    if (fileText.length > MAX_BACKUP_FILE_CHARS) {
      throw invalid('Arquivo de backup grande demais para importar.');
    }
    const payload = await decryptBackup(fileText, password);
    const { rows: plain, legacy } = validateTables(payload);
    const rows = await this.mapTables(plain, 'seal');
    const nowUtc = new Date().toISOString();
    const tables = ALL_DATA_TABLES.map((t) => this.db.table(t));
    await this.db.transaction('rw', tables, async () => {
      for (const t of ALL_DATA_TABLES) {
        const table = this.db.table(t);
        await table.clear();
        await table.bulkAdd(rows[t]);
      }
      if (legacy) await backfillTrainingXp(this.db.table('workoutSessions'), this.db.table('xpLedger'), nowUtc);
    });
  }

  private async readAll(): Promise<TableRows> {
    const tables = ALL_DATA_TABLES.map((t) => this.db.table(t));
    return this.db.transaction('r', tables, async () => {
      const out = {} as TableRows;
      for (const t of ALL_DATA_TABLES) out[t] = (await this.db.table(t).toArray()) as Row[];
      return out;
    });
  }

  /** Aplica o codec de cada tabela cifrada (fora de transação); as demais passam iguais. */
  private async mapTables(input: TableRows, op: keyof Codec): Promise<TableRows> {
    const out = { ...input };
    for (const t of ALL_DATA_TABLES) {
      const codec = CODECS[t];
      if (codec) out[t] = await Promise.all(input[t].map((r) => codec[op](this.cipher, r)));
    }
    return out;
  }
}

async function openRecord(cipher: FieldCipher, field: EncryptedField): Promise<Row> {
  const value = await openJson<unknown>(cipher, field);
  if (!isRecord(value)) throw new Error('Registro cifrado inválido.');
  return value;
}

function invalid(message: string): BackupError {
  return new BackupError('invalid_format', message);
}

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw invalid(`Campo ${field} ausente ou inválido no backup.`);
  return value;
}

/**
 * Exige as tabelas v1 e aceita a ausência das dos cortes 2 e 3 (ficam vazias); cada
 * uma é uma lista de objetos. Tabela desconhecida (inclusive `keys`) é rejeitada.
 * `legacy` = backup do corte 1 (sem `xpLedger`): pede o XP retroativo.
 */
function validateTables(payload: unknown): { rows: TableRows; legacy: boolean } {
  if (!isRecord(payload) || !isRecord(payload.tables)) throw invalid('Backup sem tabelas.');
  const { tables } = payload;
  const allowed = new Set<string>(ALL_DATA_TABLES);
  for (const name of Object.keys(tables)) {
    if (!allowed.has(name)) throw invalid(`Tabela desconhecida no backup: ${name}.`);
  }
  const optional = new Set<string>([...CUT2_TABLES, ...CUT3_TABLES]);
  const rows = {} as TableRows;
  for (const t of ALL_DATA_TABLES) {
    const list = optional.has(t) && !(t in tables) ? [] : tables[t];
    if (!Array.isArray(list) || !list.every(isRecord)) throw invalid(`Tabela ${t} ausente ou inválida no backup.`);
    rows[t] = list;
  }
  for (const r of [...rows.medicationPlans, ...rows.medicationLogs]) {
    for (const k of ['name', 'instructions', 'nameSnapshot', 'instructionsSnapshot'] as const) {
      if (k in r) requireString(r[k], k);
    }
  }
  rows.cycleEntries = rows.cycleEntries.map(checkCycleEntry);
  for (const r of rows.weightLogs) checkWith('weightLogs', validateWeightLog(r as unknown as WeightLog));
  for (const r of rows.energyProfiles) checkWith('energyProfiles', validateEnergyProfile(r as unknown as EnergyProfile));
  return { rows, legacy: !('xpLedger' in tables) };
}

function checkWith(table: string, result: ValidationResult): void {
  if (!result.ok) throw invalid(`Registro inválido em ${table} no backup: ${result.errors.join(' ')}`);
}

/**
 * Valida pelo domínio e remonta o registro por lista branca de campos (o mesmo
 * `toPayload` do CycleRepository): nada de campo extra vai para o blob cifrado.
 */
function checkCycleEntry(row: Row): Row {
  const entry = row as unknown as CycleEntry;
  const id = requireString(entry.id, 'cycleEntries.id');
  const createdAtUtc = requireString(entry.createdAtUtc, 'cycleEntries.createdAtUtc');
  if (!isIsoInstant(createdAtUtc)) throw invalid('Campo cycleEntries.createdAtUtc não é um instante ISO no backup.');
  checkWith('cycleEntries', validateCycleEntry(entry));
  return { id, ...cyclePayload(entry), createdAtUtc };
}
