import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from './db';
import { FieldCipher } from './field-cipher';

let db: RotinaDB;

beforeEach(() => {
  // Nome único por teste: nenhum estado vaza entre testes.
  db = new RotinaDB(`teste-cifra-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await db.delete();
});

async function cifraPronta(): Promise<FieldCipher> {
  const cipher = new FieldCipher(db);
  await cipher.init();
  return cipher;
}

describe('FieldCipher: chave local', () => {
  it('init cria a chave na tabela keys como AES-GCM de 256 bits não exportável', async () => {
    await cifraPronta();

    const registro = await db.keys.get('field-key');
    expect(registro).toBeDefined();
    expect(registro?.key.extractable).toBe(false);
    expect(registro?.key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
  });

  it('a chave guardada não pode ser exportada', async () => {
    await cifraPronta();

    const registro = await db.keys.get('field-key');
    if (!registro) throw new Error('chave não encontrada');
    await expect(crypto.subtle.exportKey('raw', registro.key)).rejects.toThrow();
  });

  it('init chamado de novo reaproveita a chave existente em vez de criar outra', async () => {
    const primeira = await cifraPronta();
    const cifrado = await primeira.encrypt('Vitamina D');

    const segunda = await cifraPronta();

    expect(await db.keys.count()).toBe(1);
    expect(await segunda.decrypt(cifrado)).toBe('Vitamina D');
  });
});

describe('FieldCipher: cifrar e decifrar', () => {
  it('decifrar o que foi cifrado devolve o texto original, com acentos', async () => {
    const cipher = await cifraPronta();

    const cifrado = await cipher.encrypt('Tomar após o café — 1 comprimido');

    expect(await cipher.decrypt(cifrado)).toBe('Tomar após o café — 1 comprimido');
  });

  it('o campo cifrado não contém o texto puro', async () => {
    const cipher = await cifraPronta();

    const cifrado = await cipher.encrypt('Losartana');

    expect(typeof cifrado.ivB64).toBe('string');
    expect(typeof cifrado.ciphertextB64).toBe('string');
    expect(JSON.stringify(cifrado)).not.toContain('Losartana');
  });

  it('cifrar o mesmo texto duas vezes usa IVs diferentes', async () => {
    const cipher = await cifraPronta();

    const a = await cipher.encrypt('Losartana');
    const b = await cipher.encrypt('Losartana');

    expect(a.ivB64).not.toBe(b.ivB64);
    expect(a.ciphertextB64).not.toBe(b.ciphertextB64);
  });

  it('texto vazio também faz ida e volta', async () => {
    const cipher = await cifraPronta();

    expect(await cipher.decrypt(await cipher.encrypt(''))).toBe('');
  });

  it('decifrar um campo adulterado falha', async () => {
    const cipher = await cifraPronta();
    const cifrado = await cipher.encrypt('Losartana');
    const bytes = Uint8Array.from(atob(cifrado.ciphertextB64), (c) => c.charCodeAt(0));
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    const adulterado = { ...cifrado, ciphertextB64: btoa(String.fromCharCode(...bytes)) };

    await expect(cipher.decrypt(adulterado)).rejects.toThrow();
  });
});
