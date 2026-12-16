import type { EncryptedField } from './db';
import type { FieldCipher } from './field-cipher';

/**
 * Cifra de objetos inteiros (Ciclo, peso, medidas): JSON → FieldCipher.
 * Encanamento genérico, sem regra de negócio; implementado no andaime.
 * Testes entram com o primeiro repositório que usar (T-107).
 */
export async function sealJson(cipher: FieldCipher, value: unknown): Promise<EncryptedField> {
  return cipher.encrypt(JSON.stringify(value));
}

/** Lança erro se o campo foi adulterado ou cifrado com outra chave. */
export async function openJson<T>(cipher: FieldCipher, field: EncryptedField): Promise<T> {
  return JSON.parse(await cipher.decrypt(field)) as T;
}
