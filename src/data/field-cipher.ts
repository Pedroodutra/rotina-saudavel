import type { EncryptedField, RotinaDB } from './db';

/**
 * Cifra de campos sensíveis (nome/instrução de medicamentos e snapshots).
 * A chave AES-256-GCM é gerada com `extractable: false` e guardada na tabela
 * `keys`: o JavaScript da página consegue usá-la, mas não lê os bytes dela.
 * Protege contra leitura casual do banco/backup do navegador; não protege
 * contra quem já controla o aparelho desbloqueado.
 */
export class FieldCipher {
  constructor(private readonly db: RotinaDB) {}

  /** Carrega a chave existente ou cria uma nova (uma vez por instalação). */
  async init(): Promise<void> {
    void this.db;
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async encrypt(_plain: string): Promise<EncryptedField> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async decrypt(_field: EncryptedField): Promise<string> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }
}
