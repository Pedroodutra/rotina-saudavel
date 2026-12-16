import type { IsoUtc } from './types';

/**
 * Envelope de backup cifrado (H8). Usa WebCrypto (`crypto.subtle`), que é API
 * padrão do navegador e do Node 22 — não é UI nem banco, então o domínio
 * continua testável em Node.
 *
 * Formato: JSON versionado. A senha vira chave por PBKDF2-HMAC-SHA256
 * (600.000 iterações, sal aleatório de 16 bytes); o conteúdo é cifrado com
 * AES-256-GCM (IV de 12 bytes) e o cabeçalho (formato + versão + kdf) entra
 * como AAD, então adulterar a versão quebra a decifragem.
 */

export const BACKUP_FORMAT = 'rotina-saudavel-backup';
export const BACKUP_VERSION = 1;
export const PBKDF2_ITERATIONS = 600_000;

/** Conteúdo em claro: cópia das tabelas exportadas. */
export interface BackupPayload {
  schemaVersion: number;
  exportedAtUtc: IsoUtc;
  tables: Record<string, unknown[]>;
}

export interface BackupEnvelope {
  format: typeof BACKUP_FORMAT;
  version: number;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; saltB64: string };
  cipher: { name: 'AES-GCM'; ivB64: string };
  ciphertextB64: string;
}

export type BackupErrorReason = 'invalid_format' | 'future_version' | 'wrong_password_or_tampered';

export class BackupError extends Error {
  readonly reason: BackupErrorReason;
  constructor(reason: BackupErrorReason, message: string) {
    super(message);
    this.name = 'BackupError';
    this.reason = reason;
  }
}

/** Cifra o payload. `subtle` é injetável para testes (padrão: `globalThis.crypto.subtle`). */
export async function encryptBackup(
  _payload: BackupPayload,
  _password: string,
  _subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<BackupEnvelope> {
  // SCAFFOLD: substituir em T-006
  throw new Error('não implementado');
}

/**
 * Lê o texto do arquivo, valida formato/versão e decifra.
 * Lança `BackupError` (sem efeitos colaterais) para formato inválido,
 * versão futura, senha errada ou arquivo adulterado.
 */
export async function decryptBackup(
  _fileText: string,
  _password: string,
  _subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<BackupPayload> {
  // SCAFFOLD: substituir em T-006
  throw new Error('não implementado');
}
