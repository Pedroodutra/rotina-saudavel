import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  PBKDF2_ITERATIONS,
  decryptBackup,
  encryptBackup,
  type BackupEnvelope,
  type BackupErrorReason,
  type BackupPayload,
} from './backup';

// ---------------------------------------------------------------------------
// Utilitários de teste
// ---------------------------------------------------------------------------

const SENHA = 'senha-forte-da-Ana-123';
const SENHA_ERRADA = 'senha-errada-456';

/** Tempo generoso para os testes que usam as 600.000 iterações reais. */
const TEMPO_PBKDF2_REAL = 60_000;

function payloadExemplo(): BackupPayload {
  return {
    schemaVersion: 1,
    exportedAtUtc: '2026-12-16T11:00:00.000Z',
    tables: {
      profile: [{ id: 'perfil', adultConfirmedAt: '2026-12-01T10:00:00.000Z', version: 1 }],
      waterLogs: [
        { id: 'w1', amountMl: 250, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: 'America/Sao_Paulo' },
        { id: 'w2', amountMl: 300, occurredAtUtc: '2026-12-16T12:00:00.000Z', timeZoneId: 'America/Sao_Paulo' },
      ],
      medications: [{ id: 'm1', name: 'Vitamina D', instruction: 'Tomar após o café — 1 cápsula' }],
      trainingSessions: [],
    },
  };
}

function base64ParaBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesParaBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Inverte um bit de um byte no meio do conteúdo em base64. */
function adulterarBase64(b64: string): string {
  const bytes = base64ParaBytes(b64);
  const meio = Math.floor(bytes.length / 2);
  bytes[meio] = (bytes[meio] ?? 0) ^ 0x01;
  return bytesParaBase64(bytes);
}

function paraBufferSource(dado: BufferSource): Uint8Array {
  if (dado instanceof ArrayBuffer) return new Uint8Array(dado);
  return new Uint8Array(dado.buffer, dado.byteOffset, dado.byteLength);
}

interface ChamadaPbkdf2 {
  hash: string;
  iterations: number;
  saltLength: number;
}

interface ChamadaAes {
  name: string;
  ivLength: number;
  aad: Uint8Array<ArrayBuffer> | undefined;
  tagLength: number | undefined;
  keyAlgorithm: KeyAlgorithm;
}

interface Registro {
  pbkdf2: ChamadaPbkdf2[];
  encrypt: ChamadaAes[];
  decrypt: ChamadaAes[];
}

function nomeDoHash(hash: HashAlgorithmIdentifier): string {
  return typeof hash === 'string' ? hash : hash.name;
}

function ehPbkdf2(alg: unknown): alg is Pbkdf2Params {
  return typeof alg === 'object' && alg !== null && (alg as { name?: unknown }).name === 'PBKDF2';
}

function registrarAes(alg: unknown, key: CryptoKey): ChamadaAes {
  const p = alg as AesGcmParams;
  return {
    name: p.name,
    ivLength: paraBufferSource(p.iv).byteLength,
    aad: p.additionalData ? new Uint8Array(paraBufferSource(p.additionalData)) : undefined,
    tagLength: p.tagLength,
    keyAlgorithm: key.algorithm,
  };
}

/**
 * `SubtleCrypto` que delega ao WebCrypto real, mas troca as iterações do PBKDF2
 * por um número pequeno (testes rápidos) e registra os parâmetros recebidos.
 * O cabeçalho gravado pela implementação continua sendo o dela (600.000).
 */
function criarSubtleEspiao(iteracoesForcadas: number | null = 1_000): { subtle: SubtleCrypto; registro: Registro } {
  const real = globalThis.crypto.subtle;
  const registro: Registro = { pbkdf2: [], encrypt: [], decrypt: [] };

  const trocarIteracoes = (alg: unknown): unknown => {
    if (!ehPbkdf2(alg)) return alg;
    registro.pbkdf2.push({
      hash: nomeDoHash(alg.hash),
      iterations: alg.iterations,
      saltLength: paraBufferSource(alg.salt).byteLength,
    });
    return iteracoesForcadas === null ? alg : { ...alg, iterations: iteracoesForcadas };
  };

  const subtle = new Proxy(real, {
    get(alvo, prop) {
      const valor: unknown = Reflect.get(alvo, prop, alvo);
      if (typeof valor !== 'function') return valor;
      const fn = valor as (...args: unknown[]) => unknown;
      if (prop === 'deriveKey' || prop === 'deriveBits') {
        return (alg: unknown, ...resto: unknown[]) => fn.call(alvo, trocarIteracoes(alg), ...resto);
      }
      if (prop === 'encrypt') {
        return (alg: unknown, key: CryptoKey, data: unknown) => {
          registro.encrypt.push(registrarAes(alg, key));
          return fn.call(alvo, alg, key, data);
        };
      }
      if (prop === 'decrypt') {
        return (alg: unknown, key: CryptoKey, data: unknown) => {
          registro.decrypt.push(registrarAes(alg, key));
          return fn.call(alvo, alg, key, data);
        };
      }
      return fn.bind(alvo);
    },
  }) as SubtleCrypto;

  return { subtle, registro };
}

async function esperarBackupError(promessa: Promise<unknown>, motivo: BackupErrorReason): Promise<BackupError> {
  let erro: unknown;
  try {
    await promessa;
  } catch (e) {
    erro = e;
  }
  expect(erro, 'deveria ter lançado BackupError').toBeInstanceOf(BackupError);
  const backupError = erro as BackupError;
  expect(backupError.reason).toBe(motivo);
  return backupError;
}

async function envelopeRapido(
  payload: BackupPayload = payloadExemplo(),
  senha: string = SENHA,
): Promise<{ envelope: BackupEnvelope; subtle: SubtleCrypto; registro: Registro }> {
  const { subtle, registro } = criarSubtleEspiao();
  const envelope = await encryptBackup(payload, senha, subtle);
  return { envelope, subtle, registro };
}

function comoTexto(objeto: unknown): string {
  return JSON.stringify(objeto);
}

// ---------------------------------------------------------------------------
// Testes
// ---------------------------------------------------------------------------

describe('constantes do backup', () => {
  it('exporta 600.000 iterações de PBKDF2 e a versão 1 do formato', () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    expect(BACKUP_VERSION).toBe(1);
    expect(BACKUP_FORMAT).toBe('rotina-saudavel-backup');
  });
});

describe('encryptBackup: cabeçalho do envelope', () => {
  it(
    'com o subtle padrão grava formato, versão 1 e PBKDF2-SHA256 com 600.000 iterações no cabeçalho',
    async () => {
      const envelope = await encryptBackup(payloadExemplo(), SENHA);
      expect(envelope.format).toBe(BACKUP_FORMAT);
      expect(envelope.version).toBe(BACKUP_VERSION);
      expect(envelope.kdf.name).toBe('PBKDF2');
      expect(envelope.kdf.hash).toBe('SHA-256');
      expect(envelope.kdf.iterations).toBe(600_000);
      expect(envelope.cipher.name).toBe('AES-GCM');
    },
    TEMPO_PBKDF2_REAL,
  );

  it('usa sal aleatório de 16 bytes e IV de 12 bytes, gravados em base64', async () => {
    const { envelope } = await envelopeRapido();
    expect(base64ParaBytes(envelope.kdf.saltB64)).toHaveLength(16);
    expect(base64ParaBytes(envelope.cipher.ivB64)).toHaveLength(12);
    expect(base64ParaBytes(envelope.ciphertextB64).length).toBeGreaterThan(16);
  });

  it('gera sal, IV e texto cifrado diferentes a cada exportação do mesmo conteúdo', async () => {
    const a = (await envelopeRapido()).envelope;
    const b = (await envelopeRapido()).envelope;
    expect(a.kdf.saltB64).not.toBe(b.kdf.saltB64);
    expect(a.cipher.ivB64).not.toBe(b.cipher.ivB64);
    expect(a.ciphertextB64).not.toBe(b.ciphertextB64);
  });

  it('não deixa o conteúdo em claro no arquivo exportado', async () => {
    const { envelope } = await envelopeRapido();
    const texto = comoTexto(envelope);
    expect(texto).not.toContain('Vitamina D');
    expect(texto).not.toContain('waterLogs');
    expect(texto).not.toContain(SENHA);
  });

  it('o envelope é JSON serializável (ida e volta por JSON.stringify/parse mantém os campos)', async () => {
    const { envelope } = await envelopeRapido();
    expect(JSON.parse(comoTexto(envelope))).toEqual(envelope);
  });
});

describe('encryptBackup: parâmetros criptográficos usados', () => {
  it('deriva a chave com PBKDF2-SHA256, 600.000 iterações e o sal de 16 bytes', async () => {
    const { registro } = await envelopeRapido();
    expect(registro.pbkdf2.length).toBeGreaterThanOrEqual(1);
    for (const chamada of registro.pbkdf2) {
      expect(chamada.hash).toBe('SHA-256');
      expect(chamada.iterations).toBe(600_000);
      expect(chamada.saltLength).toBe(16);
    }
  });

  it('cifra com AES-GCM de 256 bits, IV de 12 bytes e o cabeçalho como AAD não vazio', async () => {
    const { registro } = await envelopeRapido();
    expect(registro.encrypt).toHaveLength(1);
    const chamada = registro.encrypt[0];
    expect(chamada?.name).toBe('AES-GCM');
    expect(chamada?.ivLength).toBe(12);
    expect((chamada?.keyAlgorithm as AesKeyAlgorithm).length).toBe(256);
    expect(chamada?.aad).toBeDefined();
    expect(chamada?.aad?.byteLength ?? 0).toBeGreaterThan(0);
    // Tag padrão de 128 bits (ou não informada, que vale 128).
    expect([undefined, 128]).toContain(chamada?.tagLength);
  });

  it('o AAD inclui o formato e a versão do cabeçalho', async () => {
    const { registro } = await envelopeRapido();
    const aad = new TextDecoder().decode(registro.encrypt[0]?.aad);
    expect(aad).toContain(BACKUP_FORMAT);
    expect(aad).toContain(String(BACKUP_VERSION));
  });

  it('o texto cifrado não abre sem o AAD, mas abre com ele (o AAD está amarrado à cifra)', async () => {
    const { envelope, registro } = await envelopeRapido();
    const real = globalThis.crypto.subtle;
    const material = await real.importKey('raw', new TextEncoder().encode(SENHA), 'PBKDF2', false, ['deriveKey']);
    const chave = await real.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: base64ParaBytes(envelope.kdf.saltB64), iterations: 1_000 },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const iv = base64ParaBytes(envelope.cipher.ivB64);
    const cifrado = base64ParaBytes(envelope.ciphertextB64);
    const aad = registro.encrypt[0]?.aad;
    expect(aad).toBeDefined();

    const claro = await real.decrypt({ name: 'AES-GCM', iv, additionalData: aad ?? new Uint8Array() }, chave, cifrado);
    const conteudo = JSON.parse(new TextDecoder().decode(claro)) as unknown;
    expect(conteudo).toEqual(payloadExemplo());

    await expect(real.decrypt({ name: 'AES-GCM', iv }, chave, cifrado)).rejects.toThrow();
  });
});

describe('decryptBackup: ida e volta', () => {
  it('preserva o payload exatamente', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const restaurado = await decryptBackup(comoTexto(envelope), SENHA, subtle);
    expect(restaurado).toEqual(payloadExemplo());
  });

  it(
    'preserva o payload com o subtle padrão e 600.000 iterações reais',
    async () => {
      const envelope = await encryptBackup(payloadExemplo(), SENHA);
      const restaurado = await decryptBackup(comoTexto(envelope), SENHA);
      expect(restaurado).toEqual(payloadExemplo());
    },
    TEMPO_PBKDF2_REAL,
  );

  it('aceita o arquivo com JSON formatado (indentação e quebras de linha)', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const restaurado = await decryptBackup(JSON.stringify(envelope, null, 2), SENHA, subtle);
    expect(restaurado).toEqual(payloadExemplo());
  });

  it('preserva acentos, emoji e tabelas vazias', async () => {
    const payload: BackupPayload = {
      schemaVersion: 3,
      exportedAtUtc: '2026-01-01T00:00:00.000Z',
      tables: {
        medications: [{ id: 'm1', name: 'Ômega 3 ção', instruction: 'Com água 💧 — após o almoço' }],
        vazia: [],
      },
    };
    const { envelope, subtle } = await envelopeRapido(payload);
    expect(await decryptBackup(comoTexto(envelope), SENHA, subtle)).toEqual(payload);
  });

  it('aceita senha com acentos e emoji', async () => {
    const senha = 'pão-de-açúcar 🍞 ç';
    const { envelope, subtle } = await envelopeRapido(payloadExemplo(), senha);
    expect(await decryptBackup(comoTexto(envelope), senha, subtle)).toEqual(payloadExemplo());
  });

  it('usa na decifragem o mesmo AAD usado na cifragem', async () => {
    const { envelope, subtle, registro } = await envelopeRapido();
    await decryptBackup(comoTexto(envelope), SENHA, subtle);
    expect(registro.decrypt).toHaveLength(1);
    expect(registro.decrypt[0]?.aad).toEqual(registro.encrypt[0]?.aad);
  });

  it('usa na decifragem as iterações e o sal gravados no cabeçalho', async () => {
    const { envelope, subtle, registro } = await envelopeRapido();
    registro.pbkdf2.length = 0;
    await decryptBackup(comoTexto(envelope), SENHA, subtle);
    expect(registro.pbkdf2.length).toBeGreaterThanOrEqual(1);
    expect(registro.pbkdf2[0]?.iterations).toBe(envelope.kdf.iterations);
    expect(registro.pbkdf2[0]?.saltLength).toBe(16);
  });
});

describe('decryptBackup: senha errada e arquivo adulterado', () => {
  it('senha errada ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    await esperarBackupError(decryptBackup(comoTexto(envelope), SENHA_ERRADA, subtle), 'wrong_password_or_tampered');
  });

  it('senha vazia quando o backup tem senha ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    await esperarBackupError(decryptBackup(comoTexto(envelope), '', subtle), 'wrong_password_or_tampered');
  });

  it('um bit trocado no texto cifrado ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const adulterado = { ...envelope, ciphertextB64: adulterarBase64(envelope.ciphertextB64) };
    await esperarBackupError(decryptBackup(comoTexto(adulterado), SENHA, subtle), 'wrong_password_or_tampered');
  });

  it('texto cifrado truncado ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const bytes = base64ParaBytes(envelope.ciphertextB64);
    const adulterado = { ...envelope, ciphertextB64: bytesParaBase64(bytes.slice(0, bytes.length - 1)) };
    await esperarBackupError(decryptBackup(comoTexto(adulterado), SENHA, subtle), 'wrong_password_or_tampered');
  });

  it('IV adulterado ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const adulterado = { ...envelope, cipher: { ...envelope.cipher, ivB64: adulterarBase64(envelope.cipher.ivB64) } };
    await esperarBackupError(decryptBackup(comoTexto(adulterado), SENHA, subtle), 'wrong_password_or_tampered');
  });

  it('sal adulterado ⇒ BackupError "wrong_password_or_tampered"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const adulterado = { ...envelope, kdf: { ...envelope.kdf, saltB64: adulterarBase64(envelope.kdf.saltB64) } };
    await esperarBackupError(decryptBackup(comoTexto(adulterado), SENHA, subtle), 'wrong_password_or_tampered');
  });

  it('cabeçalho adulterado (iterações alteradas) ⇒ falha pelo AAD mesmo com a mesma chave', async () => {
    // O subtle espião força sempre 1.000 iterações: a chave derivada não muda,
    // então só o AAD (cabeçalho) pode denunciar a alteração.
    const { envelope, subtle } = await envelopeRapido();
    const adulterado = { ...envelope, kdf: { ...envelope.kdf, iterations: envelope.kdf.iterations + 100_000 } };
    await esperarBackupError(decryptBackup(comoTexto(adulterado), SENHA, subtle), 'wrong_password_or_tampered');
  });

  it('a mensagem do erro não revela a senha', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const erro = await esperarBackupError(
      decryptBackup(comoTexto(envelope), SENHA_ERRADA, subtle),
      'wrong_password_or_tampered',
    );
    expect(erro.message).not.toContain(SENHA_ERRADA);
    expect(erro.message).not.toContain(SENHA);
  });
});

describe('decryptBackup: versão futura', () => {
  it('versão maior que a suportada ⇒ BackupError "future_version"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const futuro = { ...envelope, version: BACKUP_VERSION + 1 };
    await esperarBackupError(decryptBackup(comoTexto(futuro), SENHA, subtle), 'future_version');
  });

  it('versão futura é reconhecida antes de tentar decifrar (mesmo com senha errada)', async () => {
    const { envelope, subtle, registro } = await envelopeRapido();
    registro.decrypt.length = 0;
    const futuro = { ...envelope, version: 99 };
    await esperarBackupError(decryptBackup(comoTexto(futuro), SENHA_ERRADA, subtle), 'future_version');
    expect(registro.decrypt).toHaveLength(0);
  });

  it('versão futura com campos desconhecidos no envelope ⇒ "future_version", não "invalid_format"', async () => {
    const futuro = {
      format: BACKUP_FORMAT,
      version: 2,
      kdf: { name: 'Argon2id', memoryKiB: 65_536 },
      cipher: { name: 'XChaCha20' },
      payloadB64: 'AAAA',
    };
    const { subtle } = criarSubtleEspiao();
    await esperarBackupError(decryptBackup(comoTexto(futuro), SENHA, subtle), 'future_version');
  });
});

describe('decryptBackup: formato inválido', () => {
  const casos: [string, string][] = [
    ['texto vazio', ''],
    ['texto que não é JSON', 'isto não é um backup'],
    ['JSON nulo', 'null'],
    ['JSON que é uma lista', '[]'],
    ['JSON que é um número', '42'],
    ['objeto vazio', '{}'],
  ];

  for (const [descricao, texto] of casos) {
    it(`${descricao} ⇒ BackupError "invalid_format"`, async () => {
      const { subtle } = criarSubtleEspiao();
      await esperarBackupError(decryptBackup(texto, SENHA, subtle), 'invalid_format');
    });
  }

  it('formato com outro nome ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const outro = { ...envelope, format: 'outro-app-backup' };
    await esperarBackupError(decryptBackup(comoTexto(outro), SENHA, subtle), 'invalid_format');
  });

  it('sem o campo "format" ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const { format: _format, ...semFormato } = envelope;
    await esperarBackupError(decryptBackup(comoTexto(semFormato), SENHA, subtle), 'invalid_format');
  });

  it('versão que não é número ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const invalido = { ...envelope, version: '1' };
    await esperarBackupError(decryptBackup(comoTexto(invalido), SENHA, subtle), 'invalid_format');
  });

  it('versão zero ou negativa ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    await esperarBackupError(decryptBackup(comoTexto({ ...envelope, version: 0 }), SENHA, subtle), 'invalid_format');
    await esperarBackupError(decryptBackup(comoTexto({ ...envelope, version: -1 }), SENHA, subtle), 'invalid_format');
  });

  it('sem o texto cifrado ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const { ciphertextB64: _c, ...semCifrado } = envelope;
    await esperarBackupError(decryptBackup(comoTexto(semCifrado), SENHA, subtle), 'invalid_format');
  });

  it('sem o bloco "kdf" ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const { kdf: _kdf, ...semKdf } = envelope;
    await esperarBackupError(decryptBackup(comoTexto(semKdf), SENHA, subtle), 'invalid_format');
  });

  it('sem o IV ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const semIv = { ...envelope, cipher: { name: 'AES-GCM' } };
    await esperarBackupError(decryptBackup(comoTexto(semIv), SENHA, subtle), 'invalid_format');
  });

  it('KDF desconhecida na versão 1 ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const invalido = { ...envelope, kdf: { ...envelope.kdf, name: 'scrypt' } };
    await esperarBackupError(decryptBackup(comoTexto(invalido), SENHA, subtle), 'invalid_format');
  });

  it('cifra desconhecida na versão 1 ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const invalido = { ...envelope, cipher: { ...envelope.cipher, name: 'AES-CBC' } };
    await esperarBackupError(decryptBackup(comoTexto(invalido), SENHA, subtle), 'invalid_format');
  });

  it('iterações não numéricas ⇒ BackupError "invalid_format"', async () => {
    const { envelope, subtle } = await envelopeRapido();
    const invalido = { ...envelope, kdf: { ...envelope.kdf, iterations: 'muitas' } };
    await esperarBackupError(decryptBackup(comoTexto(invalido), SENHA, subtle), 'invalid_format');
  });

  it('formato inválido não chega a tentar decifrar', async () => {
    const { subtle, registro } = criarSubtleEspiao();
    await esperarBackupError(decryptBackup('{"format":"x"}', SENHA, subtle), 'invalid_format');
    expect(registro.decrypt).toHaveLength(0);
    expect(registro.pbkdf2).toHaveLength(0);
  });
});

describe('BackupError', () => {
  it('é um Error com nome "BackupError" e expõe o motivo', async () => {
    const { subtle } = criarSubtleEspiao();
    const erro = await esperarBackupError(decryptBackup('nada', SENHA, subtle), 'invalid_format');
    expect(erro).toBeInstanceOf(Error);
    expect(erro.name).toBe('BackupError');
    expect(erro.message.length).toBeGreaterThan(0);
  });
});
