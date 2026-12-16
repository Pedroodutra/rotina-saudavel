import type { RotinaDB } from './db';
import type { FieldCipher } from './field-cipher';

/**
 * Exporta/importa todas as tabelas de USER_DATA_TABLES.
 * Exportar: lê tudo, decifra campos sensíveis (a chave local não sai do
 * aparelho), monta BackupPayload e chama `encryptBackup`.
 * Importar: `decryptBackup` primeiro (sem tocar no banco); só então, numa
 * única transação Dexie 'rw' sobre todas as tabelas, limpa e regrava
 * re-cifrando com a chave local. Qualquer erro ⇒ rollback automático.
 */
export class BackupService {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
  ) {}

  /** Devolve o arquivo pronto para o Compartilhar (`application/json`). */
  async exportFile(_password: string): Promise<File> {
    void this.db;
    void this.cipher;
    // SCAFFOLD: substituir em T-009
    throw new Error('não implementado');
  }

  async importFile(_fileText: string, _password: string): Promise<void> {
    // SCAFFOLD: substituir em T-009
    throw new Error('não implementado');
  }
}
