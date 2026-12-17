import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { ENERGY_CONSENT_VERSION } from '../../domain/energy';
import type { MeasuresDraft } from '../../domain/setup';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository } from './energy-repo';
import { ProfileRepository } from './profile-repo';

/**
 * T-307 (H17, D3-5): "Ligar o Balanço" no cadastro inicial.
 * `enableWithMeasures(draft, nowUtc, timeZoneId)` cifra medidas e peso FORA da
 * transação e depois grava consentimento + flag + perfil + peso numa única
 * transação. Falha ⇒ nada gravado. Campos pulados ficam ausentes.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
/** 17/12/2026 09:00 em São Paulo. */
const AGORA: IsoUtc = '2026-12-17T12:00:00.000Z';
const HOJE: LocalDate = '2026-12-17';

const COMPLETO: MeasuresDraft = {
  heightCm: 170,
  birthYear: 1990,
  weightGrams: 72_500,
  sex: 'female',
  activityLevel: 'mostly_sitting',
};

let db: RotinaDB;
let cipher: FieldCipher;
let repo: EnergyRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-cadastro-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  repo = new EnergyRepository(db, cipher, new ConsentRepository(db));
  await new ProfileRepository(db).confirmAdult('2026-12-17T11:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

async function nadaGravado(): Promise<void> {
  expect(await db.consentRecords.count()).toBe(0);
  expect(await db.energyProfiles.count()).toBe(0);
  expect(await db.weightLogs.count()).toBe(0);
  expect((await db.profile.get('singleton'))?.energyEnabled).not.toBe(true);
}

describe('EnergyRepository.enableWithMeasures: as 5 medidas', () => {
  it('liga o Balanço (flag + consentimento vigente)', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    expect(await repo.isEnabled()).toBe(true);
  });

  it('grava o consentimento do Balanço na versão atual do texto, com o instante dado', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    expect(await db.consentRecords.toArray()).toEqual([
      expect.objectContaining({ scope: 'energy', policyVersion: ENERGY_CONSENT_VERSION, grantedAtUtc: AGORA }),
    ]);
  });

  it('grava o perfil com altura, ano, sexo e atividade valendo a partir de hoje', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    expect(await repo.currentProfile(HOJE)).toMatchObject({
      effectiveFrom: HOJE,
      heightCm: 170,
      birthYear: 1990,
      sex: 'female',
      activityLevel: 'mostly_sitting',
    });
  });

  it('grava uma pesagem com o peso informado, o instante e o dia local', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    expect(await repo.listWeights()).toEqual([
      expect.objectContaining({ weightGrams: 72_500, recordedAtUtc: AGORA, localDate: HOJE, timeZoneId: SP }),
    ]);
  });

  it('aceite H17: depois dele, o dia de hoje já tem estimativa, sem nada faltando', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    const dia = await repo.day(HOJE);
    expect(dia.estimate.ok).toBe(true);
    expect(dia.estimate).not.toHaveProperty('missing');
  });

  it('o perfil fica cifrado no banco: a leitura crua não tem as medidas', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    const [registro] = await db.energyProfiles.toArray();
    expect(Object.keys(registro ?? {}).sort()).toEqual(['createdAtUtc', 'effectiveFrom', 'id', 'payloadEnc']);
    const cru = JSON.stringify(registro);
    for (const termo of ['heightCm', 'birthYear', 'female', 'mostly_sitting']) expect(cru).not.toContain(termo);
  });

  it('o peso fica cifrado no banco: a leitura crua não tem weightGrams', async () => {
    await repo.enableWithMeasures(COMPLETO, AGORA, SP);
    const [registro] = await db.weightLogs.toArray();
    expect(registro).toBeDefined();
    expect(registro).not.toHaveProperty('weightGrams');
    expect(registro).toHaveProperty('weightGramsEnc');
  });
});

describe('EnergyRepository.enableWithMeasures: passos pulados', () => {
  it('sem peso nem sexo: liga o Balanço e grava as outras medidas', async () => {
    const { weightGrams: _p, sex: _s, ...parcial } = COMPLETO;
    await repo.enableWithMeasures(parcial, AGORA, SP);
    expect(await repo.isEnabled()).toBe(true);
    const perfil = await repo.currentProfile(HOJE);
    expect(perfil).toMatchObject({ heightCm: 170, birthYear: 1990, activityLevel: 'mostly_sitting' });
    expect(perfil).not.toHaveProperty('sex');
  });

  it('sem peso: não grava pesagem', async () => {
    const { weightGrams: _p, ...semPeso } = COMPLETO;
    await repo.enableWithMeasures(semPeso, AGORA, SP);
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('sem peso nem sexo: a estimativa de hoje diz o que falta', async () => {
    const { weightGrams: _p, sex: _s, ...parcial } = COMPLETO;
    await repo.enableWithMeasures(parcial, AGORA, SP);
    const { estimate } = await repo.day(HOJE);
    expect(estimate.ok).toBe(false);
    if (!estimate.ok) expect([...estimate.missing].sort()).toEqual(['sex', 'weight']);
  });

  it('tudo pulado: o Balanço fica ligado e a estimativa pede as 5 medidas', async () => {
    await repo.enableWithMeasures({}, AGORA, SP);
    expect(await repo.isEnabled()).toBe(true);
    const { estimate } = await repo.day(HOJE);
    expect(estimate.ok).toBe(false);
    if (!estimate.ok) expect([...estimate.missing].sort()).toEqual(['activityLevel', 'birthYear', 'height', 'sex', 'weight']);
  });
});

describe('EnergyRepository.enableWithMeasures: cifra fora da transação, grava numa só', () => {
  it('toda cifragem acontece fora de uma transação Dexie', async () => {
    const original = cipher.encrypt.bind(cipher);
    const dentroDeTransacao: boolean[] = [];
    vi.spyOn(cipher, 'encrypt').mockImplementation((texto: string) => {
      dentroDeTransacao.push(Dexie.currentTransaction !== null);
      return original(texto);
    });

    await repo.enableWithMeasures(COMPLETO, AGORA, SP);

    expect(dentroDeTransacao.length).toBeGreaterThanOrEqual(2);
    expect(dentroDeTransacao.every((d) => !d)).toBe(true);
  });

  it('a cifragem termina antes de a transação de escrita começar', async () => {
    const encrypt = vi.spyOn(cipher, 'encrypt');
    const transacao = vi.spyOn(db, 'transaction');

    await repo.enableWithMeasures(COMPLETO, AGORA, SP);

    const ultimaCifra = Math.max(...encrypt.mock.invocationCallOrder);
    const primeiraTransacao = Math.min(...transacao.mock.invocationCallOrder);
    expect(encrypt).toHaveBeenCalled();
    expect(transacao).toHaveBeenCalled();
    expect(ultimaCifra).toBeLessThan(primeiraTransacao);
  });

  it('falha ao gravar o peso ⇒ nada gravado (nem consentimento, nem flag, nem perfil)', async () => {
    db.weightLogs.hook('creating', () => {
      throw new Error('falha injetada');
    });

    await expect(repo.enableWithMeasures(COMPLETO, AGORA, SP)).rejects.toThrow();

    await nadaGravado();
  });

  it('falha ao gravar o perfil ⇒ nada gravado', async () => {
    db.energyProfiles.hook('creating', () => {
      throw new Error('falha injetada');
    });

    await expect(repo.enableWithMeasures(COMPLETO, AGORA, SP)).rejects.toThrow();

    await nadaGravado();
  });

  it('falha na cifragem ⇒ nada gravado', async () => {
    vi.spyOn(cipher, 'encrypt').mockRejectedValue(new Error('sem chave'));

    await expect(repo.enableWithMeasures(COMPLETO, AGORA, SP)).rejects.toThrow();

    await nadaGravado();
  });

  it('sem perfil (portão 18+ não confirmado) ⇒ rejeita e nada gravado', async () => {
    await db.profile.clear();

    await expect(repo.enableWithMeasures(COMPLETO, AGORA, SP)).rejects.toThrow();

    expect(await db.consentRecords.count()).toBe(0);
    expect(await db.energyProfiles.count()).toBe(0);
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('medida inválida (altura 300 cm) ⇒ rejeita e nada gravado', async () => {
    await expect(repo.enableWithMeasures({ ...COMPLETO, heightCm: 300 }, AGORA, SP)).rejects.toThrow();

    await nadaGravado();
  });

  it('peso inválido (10 kg) ⇒ rejeita e nada gravado', async () => {
    await expect(repo.enableWithMeasures({ ...COMPLETO, weightGrams: 10_000 }, AGORA, SP)).rejects.toThrow();

    await nadaGravado();
  });

  it('fuso inválido ⇒ rejeita e nada gravado', async () => {
    await expect(repo.enableWithMeasures(COMPLETO, AGORA, 'Fuso/Inexistente')).rejects.toThrow();

    await nadaGravado();
  });
});
