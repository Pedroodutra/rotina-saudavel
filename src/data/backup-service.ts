import { USER_DATA_TABLES, type MedicationLogRecord, type MedicationPlanRecord, type RotinaDB, type UserDataTable } from './db';
import type { FieldCipher } from './field-cipher';
import { BackupError, decryptBackup, encryptBackup, type BackupPayload } from '../domain/backup';

const SCHEMA_VERSION = 1;
const FILE_TYPE = 'application/json';

type Row = Record<string, unknown>;
type TableRows = Record<UserDataTable, Row[]>;

/**
 * Exporta/importa todas as tabelas de USER_DATA_TABLES.
 * Exportar: lê tudo, decifra campos sensíveis (a chave local não sai do
 * aparelho), monta BackupPayload e chama `encryptBackup`.
 * Importar: `decryptBackup` e validação primeiro (sem tocar no banco); depois
 * re-cifra os medicamentos com a chave local, ainda fora da transação
 * (aguardar WebCrypto dentro de uma transação Dexie a encerraria). Só então,
 * numa única transação 'rw' sobre todas as tabelas, limpa e regrava.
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
    const tables: TableRows = {
      ...stored,
      medicationPlans: await Promise.all(
        (stored.medicationPlans as MedicationPlanRecord[]).map((r) => this.decryptPlan(r)),
      ),
      medicationLogs: await Promise.all(
        (stored.medicationLogs as MedicationLogRecord[]).map((r) => this.decryptLog(r)),
      ),
    };
    const exportedAtUtc = new Date().toISOString();
    const payload: BackupPayload = { schemaVersion: SCHEMA_VERSION, exportedAtUtc, tables };
    const envelope = await encryptBackup(payload, password);
    const stamp = exportedAtUtc.slice(0, 10);
    return new File([JSON.stringify(envelope)], `rotina-saudavel-backup-${stamp}.json`, { type: FILE_TYPE });
  }

  async importFile(fileText: string, password: string): Promise<void> {
    const payload = await decryptBackup(fileText, password);
    const plain = validateTables(payload);
    const rows: TableRows = {
      ...plain,
      medicationPlans: await Promise.all(plain.medicationPlans.map((r) => this.encryptPlan(r))),
      medicationLogs: await Promise.all(plain.medicationLogs.map((r) => this.encryptLog(r))),
    };
    const tables = USER_DATA_TABLES.map((t) => this.db.table(t));
    await this.db.transaction('rw', tables, async () => {
      for (const t of USER_DATA_TABLES) {
        const table = this.db.table(t);
        await table.clear();
        await table.bulkAdd(rows[t]);
      }
    });
  }

  private async readAll(): Promise<TableRows> {
    const tables = USER_DATA_TABLES.map((t) => this.db.table(t));
    return this.db.transaction('r', tables, async () => {
      const out = {} as TableRows;
      for (const t of USER_DATA_TABLES) out[t] = (await this.db.table(t).toArray()) as Row[];
      return out;
    });
  }

  private async decryptPlan({ nameEnc, instructionsEnc, ...rest }: MedicationPlanRecord): Promise<Row> {
    return { ...rest, name: await this.cipher.decrypt(nameEnc), instructions: await this.cipher.decrypt(instructionsEnc) };
  }

  private async decryptLog({ nameSnapshotEnc, instructionsSnapshotEnc, ...rest }: MedicationLogRecord): Promise<Row> {
    return {
      ...rest,
      nameSnapshot: await this.cipher.decrypt(nameSnapshotEnc),
      instructionsSnapshot: await this.cipher.decrypt(instructionsSnapshotEnc),
    };
  }

  private async encryptPlan(row: Row): Promise<Row> {
    const { name, instructions, ...rest } = row;
    return {
      ...rest,
      nameEnc: await this.cipher.encrypt(requireString(name, 'medicationPlans.name')),
      instructionsEnc: await this.cipher.encrypt(requireString(instructions, 'medicationPlans.instructions')),
    };
  }

  private async encryptLog(row: Row): Promise<Row> {
    const { nameSnapshot, instructionsSnapshot, ...rest } = row;
    return {
      ...rest,
      nameSnapshotEnc: await this.cipher.encrypt(requireString(nameSnapshot, 'medicationLogs.nameSnapshot')),
      instructionsSnapshotEnc: await this.cipher.encrypt(
        requireString(instructionsSnapshot, 'medicationLogs.instructionsSnapshot'),
      ),
    };
  }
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

/** Exige exatamente as USER_DATA_TABLES, cada uma como lista de objetos (nunca `keys`). */
function validateTables(payload: unknown): TableRows {
  if (!isRecord(payload) || !isRecord(payload.tables)) throw invalid('Backup sem tabelas.');
  const { tables } = payload;
  const allowed = new Set<string>(USER_DATA_TABLES);
  for (const name of Object.keys(tables)) {
    if (!allowed.has(name)) throw invalid(`Tabela desconhecida no backup: ${name}.`);
  }
  const out = {} as TableRows;
  for (const t of USER_DATA_TABLES) {
    const rows = tables[t];
    if (!Array.isArray(rows) || !rows.every(isRecord)) throw invalid(`Tabela ${t} ausente ou inválida no backup.`);
    out[t] = rows;
  }
  for (const r of [...out.medicationPlans, ...out.medicationLogs]) {
    for (const k of ['name', 'instructions', 'nameSnapshot', 'instructionsSnapshot'] as const) {
      if (k in r) requireString(r[k], k);
    }
  }
  return out;
}
