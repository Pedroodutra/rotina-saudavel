import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from './db';
import { FieldCipher } from './field-cipher';
import { openJson, sealJson } from './sealed';

const VALOR = { occurredOn: '2026-12-10', symptoms: ['cramps'], energyLevel: 4, notes: 'Observação sigilosa' };

let db: RotinaDB;
let cipher: FieldCipher;

beforeEach(async () => {
  db = new RotinaDB(`teste-sealed-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
});

afterEach(async () => {
  await db.delete();
});

describe('sealJson / openJson', () => {
  it('abrir o que foi selado devolve o mesmo objeto', async () => {
    const selado = await sealJson(cipher, VALOR);

    expect(await openJson(cipher, selado)).toEqual(VALOR);
  });

  it('o campo selado não contém o conteúdo em claro', async () => {
    const texto = JSON.stringify(await sealJson(cipher, VALOR));

    expect(texto).not.toContain('Observação sigilosa');
    expect(texto).not.toContain('cramps');
    expect(texto).not.toContain('2026-12-10');
  });

  it('campo adulterado gera erro ao abrir', async () => {
    const selado = await sealJson(cipher, VALOR);
    const bytes = Uint8Array.from(atob(selado.ciphertextB64), (c) => c.charCodeAt(0));
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    const adulterado = { ...selado, ciphertextB64: btoa(String.fromCharCode(...bytes)) };

    await expect(openJson(cipher, adulterado)).rejects.toThrow();
  });

  it('campo selado com outra chave gera erro ao abrir', async () => {
    const outroDb = new RotinaDB(`teste-sealed-outro-${crypto.randomUUID()}`);
    const outra = new FieldCipher(outroDb);
    await outra.init();
    try {
      const selado = await sealJson(outra, VALOR);

      await expect(openJson(cipher, selado)).rejects.toThrow();
    } finally {
      await outroDb.delete();
    }
  });
});
