import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import { dayNumberToLocalDate, localDateToDayNumber } from '../../domain/time';
import { ENERGY_MODEL_VERSION, type EnergyProfile } from '../../domain/energy';
import {
  CALIBRATION_WINDOW_DAYS,
  calibrate,
  type CalibrationDay,
  type CalibrationResult,
} from '../../domain/energy-calibration';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository, type EnergyDay } from './energy-repo';
import { NutritionRepository } from './nutrition-repo';
import { ProfileRepository } from './profile-repo';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-16T11:05:00.000Z';
const HOJE: LocalDate = '2026-12-16';
const ONTEM: LocalDate = '2026-12-15';

/**
 * Contrato da seção 5 do plano (D-E2..D-E4) que o andaime ainda não declara:
 * `calibration(today)` devolve `calibrate()` sobre os 28 dias que terminam em
 * `today`, montados a partir de `day()` (ingestão, marca de dia completo,
 * gasto da fórmula e pesagem do dia).
 */
type EnergyDayV2 = EnergyDay & { intakeComplete: boolean };
type RepoV2 = Omit<EnergyRepository, 'day'> & {
  day(date: LocalDate): Promise<EnergyDayV2>;
  calibration(today: LocalDate): Promise<CalibrationResult>;
};

type NovoPerfil = Omit<EnergyProfile, 'id' | 'createdAtUtc'>;

const PERFIL_COMPLETO: NovoPerfil = {
  effectiveFrom: '2026-10-01',
  heightCm: 170,
  birthYear: 1990,
  sex: 'male',
  activityLevel: 'standing_walking',
  trainingIntensity: 'moderate',
};

let db: RotinaDB;
let base: EnergyRepository;
let repo: RepoV2;
let nutricao: NutritionRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-calib-${crypto.randomUUID()}`);
  const cipher = new FieldCipher(db);
  await cipher.init();
  base = new EnergyRepository(db, cipher, new ConsentRepository(db));
  repo = base as unknown as RepoV2;
  nutricao = new NutritionRepository(db);
  alimentoId = undefined;
  await new ProfileRepository(db).confirmAdult('2026-10-01T10:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SAO_PAULO });
  await base.enable(AGORA);
});

afterEach(async () => {
  await db.delete();
});

function meioDia(date: LocalDate): IsoUtc {
  return `${date}T15:00:00.000Z`;
}

function diasAntes(date: LocalDate, n: number): LocalDate {
  return dayNumberToLocalDate(localDateToDayNumber(date) - n);
}

let alimentoId: string | undefined;

async function comer(date: LocalDate, kcal: number): Promise<void> {
  if (!alimentoId) {
    const food = await nutricao.saveFood(
      {
        id: crypto.randomUUID(),
        name: 'Comida',
        baseQuantityMilli: 1_000,
        baseUnit: 'g',
        perBase: { energyMilliKcal: 1_000, proteinMg: 0, carbsMg: 0, fatMg: 0 },
      },
      AGORA,
    );
    alimentoId = food.id;
  }
  const meal = await nutricao.createMeal({ mealType: 'lunch', occurredAtUtc: meioDia(date), timeZoneId: SAO_PAULO }, AGORA);
  await nutricao.addItem(meal.id, alimentoId, kcal * 1_000);
}

async function pesar(date: LocalDate, kg: number): Promise<void> {
  await base.addWeight(Math.round(kg * 1000), meioDia(date), SAO_PAULO);
}

/** A janela que o repositório deve entregar a `calibrate`, montada pelo próprio `day()`. */
async function janelaEsperada(today: LocalDate): Promise<CalibrationDay[]> {
  const days: CalibrationDay[] = [];
  for (let i = CALIBRATION_WINDOW_DAYS - 1; i >= 0; i--) {
    const d = await repo.day(diasAntes(today, i));
    const day: CalibrationDay = { date: d.localDate, complete: d.intakeComplete };
    if (d.intakeKcal !== undefined) day.intakeKcal = d.intakeKcal;
    if (d.estimate.ok) day.formulaKcal = (d.estimate.expenditure.min + d.estimate.expenditure.max) / 2;
    if (d.weightKg !== undefined) day.weightKg = d.weightKg;
    days.push(day);
  }
  return days;
}

describe('EnergyRepository.calibration: com dados suficientes', () => {
  beforeEach(async () => {
    await base.saveProfile(PERFIL_COMPLETO, '2026-10-01T12:00:00.000Z');
    // 5 pesagens na janela de 28 dias (de 19/11 a 16/12), peso caindo.
    const pesagens: [LocalDate, number][] = [
      ['2026-11-19', 80.0],
      ['2026-11-26', 79.8],
      ['2026-12-03', 79.7],
      ['2026-12-10', 79.5],
      ['2026-12-16', 79.3],
    ];
    for (const [d, kg] of pesagens) await pesar(d, kg);
    // 20 dias completos (27/11 a 16/12) de 2.000 kcal.
    for (let i = 0; i < 20; i++) {
      const d = diasAntes(HOJE, i);
      await comer(d, 2_000);
      await nutricao.markDayComplete(d, true, AGORA);
    }
    // Um dia com refeição mas sem a marca de completo (entra só na fração de completos).
    await comer('2026-11-20', 3_500);
    // Um dia completo fora da janela: não conta.
    await comer('2026-11-10', 1_000);
    await nutricao.markDayComplete('2026-11-10', true, AGORA);
  });

  it('calibra com os dias válidos e as pesagens da janela de 28 dias', async () => {
    const r = await repo.calibration(HOJE);

    expect(r.status).toBe('calibrated');
    expect(r.validDays).toBe(20);
    expect(r.weighIns).toBe(5);
    expect(r.modelVersion).toBe(ENERGY_MODEL_VERSION);
    expect(r.weightSlopeKgPerDay).toBeLessThan(0);
  });

  it('só dias marcados como completos são válidos; dia sem marca reduz a confiança w', async () => {
    const r = await repo.calibration(HOJE);

    // w = min(1, 20/28) × (20 completos / 21 com ingestão).
    expect(r.w).toBeCloseTo((20 / 28) * (20 / 21), 6);
  });

  it('o resultado é o de calibrate() sobre a janela montada a partir de day()', async () => {
    const r = await repo.calibration(HOJE);
    const e = calibrate(await janelaEsperada(HOJE), HOJE);

    expect(r).toMatchObject({ status: e.status, validDays: e.validDays, weighIns: e.weighIns, needs: e.needs });
    expect(r.k).toBeCloseTo(e.k, 6);
    expect(r.w).toBeCloseTo(e.w, 6);
    expect(r.multiplier).toBeCloseTo(e.multiplier, 6);
    expect(r.observedKcal?.point).toBeCloseTo(e.observedKcal?.point ?? Number.NaN, 4);
  });

  it('com perfil completo e pesagens, não pede para completar o perfil', async () => {
    const r = await repo.calibration(HOJE);

    expect(r.needs.map((n) => n.kind)).not.toContain('complete_profile');
  });
});

describe('EnergyRepository.calibration: dataNeeds coerente', () => {
  it('perfil incompleto ⇒ complete_profile primeiro e sem calibrar', async () => {
    const { heightCm: _semAltura, ...semAltura } = PERFIL_COMPLETO;
    await base.saveProfile(semAltura, AGORA);
    await pesar(ONTEM, 80);
    await pesar(HOJE, 79.8);
    await comer(HOJE, 2_000);
    await nutricao.markDayComplete(HOJE, true, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.status).toBe('insufficient_data');
    expect(r.needs[0]).toEqual({ kind: 'complete_profile' });
    expect(r.multiplier).toBe(1);
  });

  it('sem perfil nenhum ⇒ complete_profile', async () => {
    const r = await repo.calibration(HOJE);

    expect(r.needs).toContainEqual({ kind: 'complete_profile' });
  });

  it('sem pesagens ⇒ pede pesagem nesta semana e mais pesagens na janela', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.status).toBe('insufficient_data');
    expect(r.weighIns).toBe(0);
    expect(r.needs).toContainEqual({ kind: 'weigh_in', missingThisWeek: 2 });
    expect(r.needs).toContainEqual({ kind: 'more_weigh_ins', remaining: 4 });
  });

  it('uma pesagem nesta semana ⇒ falta uma', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);
    await pesar(HOJE, 80);

    const r = await repo.calibration(HOJE);

    expect(r.needs).toContainEqual({ kind: 'weigh_in', missingThisWeek: 1 });
    expect(r.needs).toContainEqual({ kind: 'more_weigh_ins', remaining: 3 });
  });

  it('dia recente com refeição e sem marca ⇒ pede para marcar esse dia', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);
    await pesar('2026-12-01', 80);
    await comer(ONTEM, 1_800);
    await comer(HOJE, 2_000);
    await nutricao.markDayComplete(HOJE, true, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.needs).toContainEqual({ kind: 'mark_days_complete', pendingDates: [ONTEM] });
  });

  it('conta quantos dias válidos faltam para a primeira calibração', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);
    await pesar('2026-12-01', 80);
    for (let i = 0; i < 3; i++) {
      const d = diasAntes(HOJE, i);
      await comer(d, 2_000);
      await nutricao.markDayComplete(d, true, AGORA);
    }

    const r = await repo.calibration(HOJE);

    expect(r.validDays).toBe(3);
    expect(r.needs).toContainEqual({ kind: 'more_valid_days', remaining: 11 });
    expect(r.needs.map((n) => n.kind)).not.toContain('complete_profile');
  });

  it('o estado insuficiente também é o de calibrate() sobre a janela', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);
    await pesar('2026-12-05', 80);
    await comer(ONTEM, 1_800);
    await comer(HOJE, 2_000);
    await nutricao.markDayComplete(HOJE, true, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r).toEqual(calibrate(await janelaEsperada(HOJE), HOJE));
  });
});
