import type { EncryptedField, KeyRecord, RotinaDB } from './db';

const KEY_ID: KeyRecord['id'] = 'field-key';
const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Cifra de campos sensíveis (nome/instrução de medicamentos e snapshots).
 * A chave AES-256-GCM é gerada com `extractable: false` e guardada na tabela
 * `keys`: o JavaScript da página consegue usá-la, mas não lê os bytes dela.
 * Protege contra leitura casual do banco/backup do navegador; não protege
 * contra quem já controla o aparelho desbloqueado.
 */
export class FieldCipher {
  private key: CryptoKey | undefined;

  constructor(private readonly db: RotinaDB) {}

  /** Carrega a chave existente ou cria uma nova (uma vez por instalação). */
  async init(): Promise<void> {
    const existing = await this.db.keys.get(KEY_ID);
    if (existing) {
      this.key = existing.key;
      return;
    }
    // A geração (WebCrypto) fica fora da transação: aguardar uma promise que não
    // é do IndexedDB dentro dela faria a transação ser confirmada antes da hora.
    const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    // Get-or-add atômico: se outra aba criou a chave nesse meio-tempo, usamos a dela.
    this.key = await this.db.transaction('rw', this.db.keys, async () => {
      const raced = await this.db.keys.get(KEY_ID);
      if (raced) return raced.key;
      await this.db.keys.add({ id: KEY_ID, key: generated });
      return generated;
    });
  }

  async encrypt(plain: string): Promise<EncryptedField> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.requireKey(), encoder.encode(plain));
    return { ivB64: bytesToBase64(iv), ciphertextB64: bytesToBase64(new Uint8Array(ciphertext)) };
  }

  /** Lança erro se o campo foi adulterado ou cifrado com outra chave (GCM autentica). */
  async decrypt(field: EncryptedField): Promise<string> {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(field.ivB64) },
      this.requireKey(),
      base64ToBytes(field.ciphertextB64),
    );
    return decoder.decode(plain);
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new Error('FieldCipher não inicializado: chame init() antes de cifrar ou decifrar.');
    return this.key;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
