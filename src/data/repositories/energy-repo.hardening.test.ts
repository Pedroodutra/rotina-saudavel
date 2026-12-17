/**
 * Endurecimento do Balanço (corte 2): repositório e importação seguem a mesma regra.
 *  1. `addWeight` exige gramas inteiras > 0; `saveProfile` passa por `validateEnergyProfile`.
 *  2. `validateWeightLog` confere o fuso como o repositório (`assertTimeZone`).
 *  3. Backup: `cycleEntries.createdAtUtc` precisa ser instante ISO, como em peso/perfil.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_V1_TABLES, RotinaDB, USER_DATA_TABLES } from '../db';
import { FieldCipher } from '../field-cipher';
import { BackupService } from '../backup-service';
import { BackupError, encryptBackup, type BackupPayload } from '../../domain/backup';
import { validateWeightLog, type EnergyProfile, type WeightLog } from '../../domain/energy';
import type { IsoUtc, TimeZoneId } from '../../domain/types';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository } from './energy-repo';
import { ProfileRepository } from './profile-repo';

const SP: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-16T11:05:00.000Z';
const SENHA = 'senha-forte-de-teste-123';
/** PBKDF2 com iterações reais na importação. */
const TEMPO = 60_000;

type PerfilEntrada = Omit<EnergyProfile, 'id' | 'createdAtUtc'>;

let db: RotinaDB;
let cipher: FieldCipher;
let repo: EnergyRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-hard-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  repo = new EnergyRepository(db, cipher, new ConsentRepository(db));
  await new ProfileRepository(db).confirmAdult('2026-12-01T10:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
  await repo.enable(AGORA);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

describe('EnergyRepository.addWeight — gramas inteiras', () => {
  it('peso fracionário em gramas é recusado e nada é gravado', async () => {
    await expect(repo.addWeight(70_000.5, AGORA, SP)).rejects.toThrow(/inteiro/);
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('peso inteiro positivo continua aceito', async () => {
    const log = await repo.addWeight(70_000, AGORA, SP);
    expect(log.weightGrams).toBe(70_000);
    expect(await db.weightLogs.count()).toBe(1);
  });
});

describe('EnergyRepository.saveProfile — mesma regra da importação', () => {
  const casos: Array<[string, Partial<Record<keyof PerfilEntrada, unknown>>]> = [
    ['altura absurda', { heightCm: 5_000 }],
    ['ano de nascimento fracionário', { birthYear: 1990.5 }],
    ['sexo desconhecido', { sex: 'x' }],
    ['nível de atividade desconhecido', { activityLevel: 'sofa' }],
    ['intensidade desconhecida', { trainingIntensity: 'extrema' }],
  ];
  for (const [nome, over] of casos) {
    it(`${nome} ⇒ recusa e nada é gravado`, async () => {
      const perfil = { effectiveFrom: '2026-12-01', trainingIntensity: 'moderate', ...over } as unknown as PerfilEntrada;
      await expect(repo.saveProfile(perfil, AGORA)).rejects.toThrow();
      expect(await db.energyProfiles.count()).toBe(0);
    });
  }

  it('instante de criação que não é ISO ⇒ recusa', async () => {
    await expect(repo.saveProfile({ effectiveFrom: '2026-12-01', trainingIntensity: 'moderate' }, 'ontem')).rejects.toThrow();
    expect(await db.energyProfiles.count()).toBe(0);
  });

  it('perfil parcial (só intensidade) continua aceito', async () => {
    const p = await repo.saveProfile({ effectiveFrom: '2026-12-01', trainingIntensity: 'light' }, AGORA);
    expect(p).toMatchObject({ effectiveFrom: '2026-12-01', trainingIntensity: 'light', createdAtUtc: AGORA });
    expect(await db.energyProfiles.count()).toBe(1);
  });
});

describe('validateWeightLog — fuso pela mesma regra do repositório', () => {
  const base: WeightLog = {
    id: 'p1',
    weightGrams: 70_000,
    recordedAtUtc: '2026-12-15T09:00:00.000Z',
    localDate: '2026-12-15',
    timeZoneId: SP,
    createdAtUtc: '2026-12-15T09:00:00.000Z',
  };

  it('fuso IANA real é aceito', () => {
    expect(validateWeightLog(base).ok).toBe(true);
  });

  it('fuso inexistente é recusado', () => {
    const r = validateWeightLog({ ...base, timeZoneId: 'Marte/Olympus_Mons' });
    expect(r.ok).toBe(false);
  });
});

describe('BackupService.importFile — cycleEntries.createdAtUtc instante ISO', () => {
  function payloadComCiclo(createdAtUtc: string): BackupPayload {
    const all: Record<string, unknown[]> = {};
    for (const t of BACKUP_V1_TABLES) all[t] = [];
    all.cycleEntries = [
      {
        id: 'c1',
        entryType: 'daily_log',
        occurredOn: '2026-12-14',
        symptoms: ['cramps'],
        energyLevel: 3,
        createdAtUtc,
      },
    ];
    all.weightLogs = [];
    all.energyProfiles = [];
    return { schemaVersion: 1, exportedAtUtc: '2026-12-16T10:00:00.000Z', tables: all };
  }

  async function retrato(): Promise<Record<string, unknown[]>> {
    const out: Record<string, unknown[]> = {};
    for (const t of USER_DATA_TABLES) out[t] = await db.table(t).toArray();
    return out;
  }

  it(
    'createdAtUtc que não é instante ISO ⇒ invalid_format e banco intacto',
    async () => {
      const service = new BackupService(db, cipher);
      const antes = await retrato();
      const transacao = vi.spyOn(db, 'transaction');
      const arquivo = JSON.stringify(await encryptBackup(payloadComCiclo('ontem à tarde'), SENHA));
      const erro: unknown = await service.importFile(arquivo, SENHA).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(erro).toBeInstanceOf(BackupError);
      expect((erro as BackupError).reason).toBe('invalid_format');
      expect(transacao).not.toHaveBeenCalled();
      expect(await retrato()).toEqual(antes);
    },
    TEMPO,
  );

  it(
    'createdAtUtc ISO importa',
    async () => {
      const service = new BackupService(db, cipher);
      const arquivo = JSON.stringify(await encryptBackup(payloadComCiclo('2026-12-14T12:00:00.000Z'), SENHA));
      await service.importFile(arquivo, SENHA);
      expect(await db.cycleEntries.count()).toBe(1);
    },
    TEMPO,
  );
});
