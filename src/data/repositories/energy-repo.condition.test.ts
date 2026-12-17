import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EnergyProfile, WeightCondition, WeightLog } from '../../domain/energy';
import { dayNumberToLocalDate, localDateToDayNumber } from '../../domain/time';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import { BackupService } from '../backup-service';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository } from './energy-repo';
import { NutritionRepository } from './nutrition-repo';
import { ProfileRepository } from './profile-repo';

/**
 * T-315 (H24, D3-15): pesagem com condição na camada de dados.
 * - `addWeight(gramas, instante, fuso, condição?)`: a condição fica EM CLARO ao
 *   lado da data; o peso continua cifrado.
 * - `listWeights()` devolve a condição; sem ela, o registro não ganha o campo.
 * - O backup leva a condição (a importação valida com `validateWeightLog`).
 * - `calibration()` passa a condição de cada pesagem para `calibrate`: só
 *   pesagens na mesma condição são comparadas.
 * Contrato inferido: o 4º parâmetro de `addWeight` é opcional (o andaime ainda
 * tem 3); condição fora da lista ⇒ rejeita sem gravar.
 */

type RepoT315 = Omit<EnergyRepository, 'addWeight'> & {
  addWeight(weightGrams: number, recordedAtUtc: IsoUtc, timeZoneId: TimeZoneId, condition?: WeightCondition): Promise<WeightLog>;
};

const SP: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-17T21:00:00.000Z';
const HOJE: LocalDate = '2026-12-17';
const SENHA = 'senha-forte-da-Ana-123';
const TEMPO = 30_000;

const PERFIL: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
  effectiveFrom: '2026-10-01',
  heightCm: 170,
  birthYear: 1990,
  sex: 'male',
  activityLevel: 'standing_walking',
  trainingIntensity: 'moderate',
};

let db: RotinaDB;
let cipher: FieldCipher;
let base: EnergyRepository;
let repo: RepoT315;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-condicao-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  base = new EnergyRepository(db, cipher, new ConsentRepository(db));
  repo = base as unknown as RepoT315;
  await new ProfileRepository(db).confirmAdult('2026-10-01T10:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
  await base.enable('2026-10-01T10:00:00.000Z');
});

afterEach(async () => {
  await db.delete();
});

/** Rejeita por uma regra de verdade, não pelo stub do andaime ("não implementado"). */
async function rejeitaPelaRegra(promessa: Promise<unknown>): Promise<void> {
  const erro = await promessa.then(
    () => undefined,
    (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
  );
  expect(erro, 'deveria rejeitar').toBeInstanceOf(Error);
  expect(erro?.message).not.toMatch(/não implementado/);
}

describe('addWeight com condição', () => {
  it('aceite H24: 78,4 kg "depois do treino" aparece no histórico com a condição', async () => {
    await repo.addWeight(78_400, AGORA, SP, 'post_workout');
    const [p] = await repo.listWeights();
    expect(p).toMatchObject({ weightGrams: 78_400, condition: 'post_workout', localDate: HOJE });
  });

  it('devolve o registro com a condição', async () => {
    expect(await repo.addWeight(78_400, AGORA, SP, 'fasting')).toMatchObject({ condition: 'fasting' });
  });

  it('a condição fica em claro no banco, e o peso continua cifrado', async () => {
    await repo.addWeight(78_400, AGORA, SP, 'post_workout');
    const [cru] = await db.weightLogs.toArray();
    expect(cru).toMatchObject({ condition: 'post_workout' });
    expect(JSON.stringify(cru)).not.toContain('78400');
  });

  it('sem condição, o registro não ganha o campo', async () => {
    await repo.addWeight(78_400, AGORA, SP);
    const [p] = await repo.listWeights();
    expect(p).not.toHaveProperty('condition');
  });

  it('condição fora da lista ⇒ rejeita', async () => {
    await rejeitaPelaRegra(repo.addWeight(78_400, AGORA, SP, 'apos_almoco' as unknown as WeightCondition));
  });

  it('condição fora da lista ⇒ nada gravado', async () => {
    await repo.addWeight(78_400, AGORA, SP, 'apos_almoco' as unknown as WeightCondition).catch(() => undefined);
    expect(await db.weightLogs.count()).toBe(0);
  });
});

describe('backup com a condição da pesagem', () => {
  it('exportar e importar mantém a condição', { timeout: TEMPO }, async () => {
    await repo.addWeight(78_400, AGORA, SP, 'post_workout');
    const arquivo = await (await new BackupService(db, cipher).exportFile(SENHA)).text();

    const destino = new RotinaDB(`teste-energia-condicao-destino-${crypto.randomUUID()}`);
    try {
      const cifraDestino = new FieldCipher(destino);
      await cifraDestino.init();
      await new BackupService(destino, cifraDestino).importFile(arquivo, SENHA);
      const energiaDestino = new EnergyRepository(destino, cifraDestino, new ConsentRepository(destino));
      const [p] = await energiaDestino.listWeights();
      expect(p).toMatchObject({ weightGrams: 78_400, condition: 'post_workout' });
    } finally {
      await destino.delete();
    }
  });
});

describe('calibration: só compara pesagens da mesma condição', () => {
  function diasAntes(n: number): LocalDate {
    return dayNumberToLocalDate(localDateToDayNumber(HOJE) - n);
  }

  function meioDia(date: LocalDate): IsoUtc {
    return `${date}T15:00:00.000Z`;
  }

  beforeEach(async () => {
    await base.saveProfile(PERFIL, '2026-10-01T12:00:00.000Z');
    const nutricao = new NutritionRepository(db);
    const comida = await nutricao.saveFood(
      {
        id: crypto.randomUUID(),
        name: 'Comida',
        baseQuantityMilli: 1_000,
        baseUnit: 'g',
        perBase: { energyMilliKcal: 1_000, proteinMg: 0, carbsMg: 0, fatMg: 0 },
      },
      AGORA,
    );
    for (let i = 0; i < 20; i++) {
      const d = diasAntes(i);
      const meal = await nutricao.createMeal({ mealType: 'lunch', occurredAtUtc: meioDia(d), timeZoneId: SP }, AGORA);
      await nutricao.addItem(meal.id, comida.id, 2_000 * 1_000);
      await nutricao.markDayComplete(d, true, AGORA);
    }
    // Tendência real de −0,05 kg/dia. Jejum no começo da janela; "depois do treino"
    // (+1,5 kg de água e comida) no fim. Misturadas, a inclinação sairia positiva.
    const peso = (n: number): number => 80 - 0.05 * (27 - n);
    for (const n of [27, 24, 21, 18]) await repo.addWeight(Math.round(peso(n) * 1000), meioDia(diasAntes(n)), SP, 'fasting');
    for (const n of [9, 6, 3, 0]) await repo.addWeight(Math.round((peso(n) + 1.5) * 1000), meioDia(diasAntes(n)), SP, 'post_workout');
  });

  it('a inclinação é a tendência de cada condição (−0,05 kg/dia), não a mistura', async () => {
    const r = await repo.calibration(HOJE);
    expect(r.status).toBe('calibrated');
    expect(r.weightSlopeKgPerDay).toBeCloseTo(-0.05, 6);
  });
});
