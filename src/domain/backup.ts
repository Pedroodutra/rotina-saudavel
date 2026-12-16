import type { IsoUtc } from './types';

/**
 * Envelope de backup cifrado (H8). Usa WebCrypto (`crypto.subtle`), que é API
 * padrão do navegador e do Node 22 — não é UI nem banco, então o domínio
 * continua testável em Node.
 *
 * Formato: JSON versionado. A senha vira chave por PBKDF2-HMAC-SHA256
 * (600.000 iterações, sal aleatório de 16 bytes); o conteúdo é cifrado com
 * AES-256-GCM (IV de 12 bytes) e o cabeçalho (formato + versão + kdf + cifra, com sal e IV) entra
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

const SALT_BYTES = 16;
const IV_BYTES = 12;
const AES_KEY_BITS = 256;
/** Teto para iterações lidas do arquivo: impede que um cabeçalho adulterado trave a importação. */
const MAX_PBKDF2_ITERATIONS = 10_000_000;
/** Tamanho da tag de autenticação do AES-GCM; conteúdo menor que isso não pode ser válido. */
const GCM_TAG_BYTES = 16;

type Bytes = Uint8Array<ArrayBuffer>;

/** Cifra o payload. `subtle` é injetável para testes (padrão: `globalThis.crypto.subtle`). */
export async function encryptBackup(
  payload: BackupPayload,
  password: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<BackupEnvelope> {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const header: BackupHeader = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, saltB64: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', ivB64: bytesToBase64(iv) },
  };
  const key = await deriveKey(subtle, password, salt, header.kdf.iterations, 'encrypt');
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: headerAad(header) },
    key,
    plaintext,
  );
  return { ...header, ciphertextB64: bytesToBase64(new Uint8Array(ciphertext)) };
}

/**
 * Lê o texto do arquivo, valida formato/versão e decifra.
 * Lança `BackupError` (sem efeitos colaterais) para formato inválido,
 * versão futura, senha errada ou arquivo adulterado.
 */
export async function decryptBackup(
  fileText: string,
  password: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<BackupPayload> {
  const { header, salt, iv, ciphertext } = parseEnvelope(fileText);
  const key = await deriveKey(subtle, password, salt, header.kdf.iterations, 'decrypt');

  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: headerAad(header) }, key, ciphertext);
  } catch {
    throw new BackupError(
      'wrong_password_or_tampered',
      'Não foi possível abrir o backup: senha incorreta ou arquivo alterado.',
    );
  }

  try {
    return JSON.parse(new TextDecoder().decode(plaintext)) as BackupPayload;
  } catch {
    // Só chega aqui se o próprio app gravou um conteúdo inválido (o GCM autenticou).
    throw new BackupError('invalid_format', 'O conteúdo do backup não é JSON válido.');
  }
}

// ---------------------------------------------------------------------------
// Internos
// ---------------------------------------------------------------------------

type BackupHeader = Omit<BackupEnvelope, 'ciphertextB64'>;

interface ParsedEnvelope {
  header: BackupHeader;
  salt: Bytes;
  iv: Bytes;
  ciphertext: Bytes;
}

/**
 * Serialização canônica do cabeçalho usada como AAD: ordem fixa de campos,
 * montada à mão (não depende da ordem das chaves no arquivo lido).
 */
function headerAad(h: BackupHeader): Bytes {
  const canonical = JSON.stringify([
    h.format,
    h.version,
    [h.kdf.name, h.kdf.hash, h.kdf.iterations, h.kdf.saltB64],
    [h.cipher.name, h.cipher.ivB64],
  ]);
  return new TextEncoder().encode(canonical);
}

async function deriveKey(
  subtle: SubtleCrypto,
  password: string,
  salt: Bytes,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const material = await subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    [usage],
  );
}

function invalid(message: string): BackupError {
  return new BackupError('invalid_format', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** Valida o envelope. A versão é checada antes do resto: versões futuras podem ter outro formato. */
function parseEnvelope(fileText: string): ParsedEnvelope {
  let raw: unknown;
  try {
    raw = JSON.parse(fileText);
  } catch {
    throw invalid('O arquivo não é um backup válido (JSON ilegível).');
  }
  if (!isRecord(raw) || raw.format !== BACKUP_FORMAT) {
    throw invalid('O arquivo não é um backup deste app.');
  }
  if (!isPositiveInteger(raw.version)) {
    throw invalid('Versão do backup inválida.');
  }
  if (raw.version > BACKUP_VERSION) {
    throw new BackupError('future_version', 'Este backup foi feito por uma versão mais nova do app. Atualize o app.');
  }

  const { kdf, cipher, ciphertextB64 } = raw;
  if (
    !isRecord(kdf) ||
    kdf.name !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256' ||
    !isPositiveInteger(kdf.iterations) ||
    kdf.iterations < PBKDF2_ITERATIONS ||
    kdf.iterations > MAX_PBKDF2_ITERATIONS ||
    typeof kdf.saltB64 !== 'string'
  ) {
    throw invalid('Parâmetros de derivação de chave inválidos.');
  }
  if (!isRecord(cipher) || cipher.name !== 'AES-GCM' || typeof cipher.ivB64 !== 'string') {
    throw invalid('Parâmetros de cifra inválidos.');
  }
  if (typeof ciphertextB64 !== 'string') {
    throw invalid('Conteúdo cifrado ausente.');
  }

  const salt = base64ToBytes(kdf.saltB64);
  const iv = base64ToBytes(cipher.ivB64);
  const ciphertext = base64ToBytes(ciphertextB64);
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || ciphertext.length < GCM_TAG_BYTES) {
    throw invalid('Tamanho de sal, IV ou conteúdo inválido.');
  }

  const header: BackupHeader = {
    format: BACKUP_FORMAT,
    version: raw.version,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: kdf.iterations, saltB64: kdf.saltB64 },
    cipher: { name: 'AES-GCM', ivB64: cipher.ivB64 },
  };
  return { header, salt, iv, ciphertext };
}

function randomBytes(length: number): Bytes {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Bytes {
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    throw invalid('Campo em base64 inválido.');
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
