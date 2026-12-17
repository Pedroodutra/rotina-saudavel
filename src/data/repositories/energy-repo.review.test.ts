/**
 * Testes da revisão de T-108: um por correção.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import type { EnergyProfile } from '../../domain/energy';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository, type EnergyDay } from './energy-repo';
import { ProfileRepository } from './profile-repo';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-16T11:05:00.000Z';
const HOJE: LocalDate = '2026-12-16';

const PERFIL_COMPLETO: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
  effectiveFrom: '2026-12-01',
  heightCm: 178,
  birthYear: 1991,
  sex: 'female',
  activityLevel: 'mostly_sitting',
  trainingIntensity: 'moderate',
};

/** Detalhamento de treino sem kcal (dia sem peso vigente). */
interface TrainingBreakdownV2 {
  sessionId: string;
  workSeconds: number;
  restSeconds: number;
  volumeGramReps: number;
}
type EnergyDayV2 = EnergyDay & { trainingsWithoutKcal?: TrainingBreakdownV2[] };

let db: RotinaDB;
let repo: EnergyRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-rev-${crypto.randomUUID()}`);
  const cipher = new FieldCipher(db);
  await cipher.init();
  repo = new EnergyRepository(db, cipher, new ConsentRepository(db));
  await new ProfileRepository(db).confirmAdult('2026-12-01T10:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SAO_PAULO });
  await repo.enable(AGORA);
});

afterEach(async () => {
  await db.delete();
});

describe('revisão T-108 (1): complete_profile só quando o perfil está mesmo incompleto', () => {
  it('perfil completo e nenhuma pesagem: sem complete_profile, weigh_in primeiro', async () => {
    await repo.saveProfile(PERFIL_COMPLETO, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.status).toBe('insufficient_data');
    expect(r.needs.map((n) => n.kind)).not.toContain('complete_profile');
    expect(r.needs[0]?.kind).toBe('weigh_in');
  });

  it('perfil sem altura e sem pesagem: complete_profile continua pedido', async () => {
    const { heightCm: _h, ...semAltura } = PERFIL_COMPLETO;
    await repo.saveProfile(semAltura, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.needs[0]?.kind).toBe('complete_profile');
  });

  it('perfil completo só a partir de amanhã (fora da janela): complete_profile continua pedido', async () => {
    await repo.saveProfile({ ...PERFIL_COMPLETO, effectiveFrom: '2026-12-17' }, AGORA);

    const r = await repo.calibration(HOJE);

    expect(r.needs.map((n) => n.kind)).toContain('complete_profile');
  });
});

describe('revisão T-108 (4): treino em dia sem peso vigente', () => {
  it('expõe trabalho, descanso e volume mesmo sem kcal', async () => {
    await db.exercises.add({
      id: 'ex-supino',
      name: 'Supino',
      instructions: '',
      primaryGroup: 'peito',
      equipment: 'barra',
      trackingMode: 'weight_reps',
      secondsPerRep: 4,
      builtIn: false,
    });
    await db.trainingPlans.add({
      id: 'plano-1',
      name: 'A',
      revision: 1,
      allowedWeekdays: [1, 3, 5],
      isActive: true,
      days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'ex-supino', plannedSets: 2, restSeconds: 60 }] }],
    });
    const session: WorkoutSession = {
      id: 'sessao-1',
      planId: 'plano-1',
      planRevisionSnapshot: 1,
      dayId: 'dia-a',
      dayLabelSnapshot: 'A',
      occurrenceKey: 'occ-1',
      status: 'completed',
      startedAtUtc: '2026-12-16T10:00:00.000Z',
      endedAtUtc: '2026-12-16T10:30:00.000Z',
    };
    await db.workoutSessions.add(session);
    const serie = (i: number, loggedAtUtc: IsoUtc): SetLog => ({
      id: `s-${i}`,
      sessionId: session.id,
      exerciseId: 'ex-supino',
      exerciseNameSnapshot: 'Supino',
      trackingModeSnapshot: 'weight_reps',
      setIndex: i,
      loadGrams: 50_000,
      reps: 10,
      isWarmup: false,
      loggedAtUtc,
    });
    // 2 min entre as séries: 40 s de trabalho da 2ª, 80 s de descanso (teto 120 s).
    await db.setLogs.bulkAdd([serie(0, '2026-12-16T10:05:00.000Z'), serie(1, '2026-12-16T10:07:00.000Z')]);

    const dia = (await repo.day(HOJE)) as EnergyDayV2;

    expect(dia.trainings).toEqual([]);
    expect(dia.trainingsWithoutKcal).toEqual([
      { sessionId: 'sessao-1', workSeconds: 80, restSeconds: 80, volumeGramReps: 1_000_000 },
    ]);
  });

  it('com peso vigente, o detalhamento sem kcal fica ausente', async () => {
    await repo.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    const dia = (await repo.day(HOJE)) as EnergyDayV2;
    expect(dia.trainingsWithoutKcal).toBeUndefined();
  });
});
