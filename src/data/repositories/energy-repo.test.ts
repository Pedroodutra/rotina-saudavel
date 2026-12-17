import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import {
  ACTIVITY_FACTORS,
  ENERGY_CONSENT_VERSION,
  ENERGY_MODEL_VERSION,
  REE_MARGIN,
  TRAINING_MET,
  trainingNetKcal,
  trainingSessionEnergy,
  type EnergyProfile,
  type SetForEnergy,
  type TrainingSessionEnergy,
} from '../../domain/energy';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import { ConsentRepository } from './consent-repo';
import { EnergyRepository, type EnergyDay } from './energy-repo';
import { NutritionRepository } from './nutrition-repo';
import { ProfileRepository } from './profile-repo';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const AGORA: IsoUtc = '2026-12-16T11:05:00.000Z';
const DEPOIS: IsoUtc = '2026-12-16T15:30:00.000Z';
const HOJE: LocalDate = '2026-12-16';
const ONTEM: LocalDate = '2026-12-15';

/**
 * Contrato da seção 5 do plano (H15 ampliada) que o andaime ainda não declara:
 * - `day()`/`history()` devolvem também `intakeComplete` (marca explícita de
 *   `nutritionDays`, D-E3) e `trainings` (detalhamento de cada treino CONCLUÍDO,
 *   calculado por `trainingSessionEnergy`, D-E1).
 */
interface TrainingOfDay {
  sessionId: string;
  energy: TrainingSessionEnergy;
}
type EnergyDayV2 = EnergyDay & { intakeComplete: boolean; trainings: TrainingOfDay[] };
type RepoV2 = Omit<EnergyRepository, 'day' | 'history'> & {
  day(date: LocalDate): Promise<EnergyDayV2>;
  history(today: LocalDate, days: 7 | 30): Promise<EnergyDayV2[]>;
};

type NovoPerfil = Omit<EnergyProfile, 'id' | 'createdAtUtc'>;

const PERFIL_COMPLETO: NovoPerfil = {
  effectiveFrom: '2026-12-01',
  heightCm: 178,
  birthYear: 1991,
  sex: 'female',
  activityLevel: 'mostly_sitting',
  trainingIntensity: 'moderate',
};

let db: RotinaDB;
let cipher: FieldCipher;
let consent: ConsentRepository;
let base: EnergyRepository;
let repo: RepoV2;
let nutricao: NutritionRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-energia-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  consent = new ConsentRepository(db);
  base = new EnergyRepository(db, cipher, consent);
  repo = base as unknown as RepoV2;
  nutricao = new NutritionRepository(db);
  await new ProfileRepository(db).confirmAdult('2026-12-01T10:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SAO_PAULO });
});

afterEach(async () => {
  await db.delete();
});

// ---- ajudantes ----------------------------------------------------------------

/** Meio-dia em São Paulo (UTC−3) do dia local. */
function meioDia(date: LocalDate): IsoUtc {
  return `${date}T15:00:00.000Z`;
}

async function ligar(): Promise<void> {
  await base.enable(AGORA);
}

/** Registra uma refeição de `kcal` inteiras no dia local (alimento de 1 kcal por grama). */
async function comer(date: LocalDate, kcal: number): Promise<void> {
  const food = await nutricao.saveFood(
    {
      id: crypto.randomUUID(),
      name: `Comida ${crypto.randomUUID().slice(0, 6)}`,
      baseQuantityMilli: 1_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 1_000, proteinMg: 0, carbsMg: 0, fatMg: 0 },
    },
    AGORA,
  );
  const meal = await nutricao.createMeal({ mealType: 'lunch', occurredAtUtc: meioDia(date), timeZoneId: SAO_PAULO }, AGORA);
  await nutricao.addItem(meal.id, food.id, kcal * 1_000);
}

const SUPINO = 'ex-supino';
const AGACHAMENTO = 'ex-agachamento';
const PLANO = 'plano-1';
const DESCANSO_SUPINO = 60;
const DESCANSO_AGACHAMENTO = 90;
const SEG_POR_REP_SUPINO = 4;

async function catalogo(): Promise<void> {
  await db.exercises.bulkAdd([
    {
      id: SUPINO,
      name: 'Supino',
      instructions: '',
      primaryGroup: 'peito',
      equipment: 'barra',
      trackingMode: 'weight_reps',
      secondsPerRep: SEG_POR_REP_SUPINO,
      builtIn: false,
    },
    {
      id: AGACHAMENTO,
      name: 'Agachamento',
      instructions: '',
      primaryGroup: 'pernas',
      equipment: 'barra',
      trackingMode: 'weight_reps',
      builtIn: false,
    },
  ]);
  await db.trainingPlans.add({
    id: PLANO,
    name: 'AB',
    revision: 1,
    allowedWeekdays: [1, 3, 5],
    isActive: true,
    days: [
      {
        id: 'dia-a',
        label: 'A',
        exercises: [
          { exerciseId: SUPINO, plannedSets: 3, restSeconds: DESCANSO_SUPINO },
          { exerciseId: AGACHAMENTO, plannedSets: 3, restSeconds: DESCANSO_AGACHAMENTO },
        ],
      },
    ],
  });
}

interface SerieSimples {
  exerciseId: string;
  loadGrams: number;
  reps: number;
  rir?: number;
  isWarmup?: boolean;
  loggedAtUtc: IsoUtc;
}

async function sessao(
  status: WorkoutSession['status'],
  startedAtUtc: IsoUtc,
  endedAtUtc: IsoUtc,
  series: readonly SerieSimples[],
): Promise<string> {
  const id = crypto.randomUUID();
  const session: WorkoutSession = {
    id,
    planId: PLANO,
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `occ-${id}`,
    status,
    startedAtUtc,
  };
  if (status !== 'in_progress') session.endedAtUtc = endedAtUtc;
  await db.workoutSessions.add(session);
  const sets = series.map((s, i): SetLog => {
    const set: SetLog = {
      id: crypto.randomUUID(),
      sessionId: id,
      exerciseId: s.exerciseId,
      exerciseNameSnapshot: s.exerciseId === SUPINO ? 'Supino' : 'Agachamento',
      trackingModeSnapshot: 'weight_reps',
      setIndex: i,
      loadGrams: s.loadGrams,
      reps: s.reps,
      isWarmup: s.isWarmup ?? false,
      loggedAtUtc: s.loggedAtUtc,
    };
    if (s.rir !== undefined) set.rir = s.rir;
    return set;
  });
  await db.setLogs.bulkAdd(sets);
  return id;
}

function paraEnergia(series: readonly SerieSimples[]): SetForEnergy[] {
  return series.map((s) => {
    const set: SetForEnergy = {
      exerciseId: s.exerciseId,
      loadGrams: s.loadGrams,
      reps: s.reps,
      isWarmup: s.isWarmup ?? false,
      loggedAtUtc: s.loggedAtUtc,
    };
    if (s.rir !== undefined) set.rir = s.rir;
    return set;
  });
}

/** Gasto esperado com as variáveis do catálogo/plano acima. */
function esperado(series: readonly SerieSimples[], weightKg: number, e1rm: Record<string, number | undefined>): TrainingSessionEnergy {
  return trainingSessionEnergy({
    sets: paraEnergia(series),
    secondsPerRepByExercise: { [SUPINO]: SEG_POR_REP_SUPINO, [AGACHAMENTO]: undefined },
    plannedRestSecondsByExercise: { [SUPINO]: DESCANSO_SUPINO, [AGACHAMENTO]: DESCANSO_AGACHAMENTO },
    bestE1rmGramsByExercise: e1rm,
    weightKg,
  });
}

/** e1RM grande o bastante para nenhuma série contar como vigorosa pela carga. */
const E1RM_ALTO = 1_000_000_000;

// ---- ligar e desligar -----------------------------------------------------------

describe('EnergyRepository: ligar e desligar com consentimento', () => {
  it('o Balanço vem desligado por padrão', async () => {
    expect(await base.isEnabled()).toBe(false);
  });

  it('ligar grava o consentimento do Balanço com data e versão do texto', async () => {
    await ligar();

    const registros = await db.consentRecords.toArray();
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ scope: 'energy', policyVersion: ENERGY_CONSENT_VERSION, grantedAtUtc: AGORA });
  });

  it('ligar marca o flag do Balanço no perfil', async () => {
    await ligar();

    expect((await db.profile.get('singleton'))?.energyEnabled).toBe(true);
    expect(await base.isEnabled()).toBe(true);
  });

  it('consentimento e flag na mesma transação: falha no perfil não deixa consentimento solto', async () => {
    const falhar = (): never => {
      throw new Error('falha injetada');
    };
    db.profile.hook('updating', falhar);
    db.profile.hook('creating', falhar);

    await expect(ligar()).rejects.toThrow('falha injetada');

    expect(await db.consentRecords.count()).toBe(0);
  });

  it('flag ligado sem consentimento não conta como ligado', async () => {
    await db.profile.update('singleton', { energyEnabled: true });

    expect(await base.isEnabled()).toBe(false);
  });

  it('consentimento revogado faz o Balanço contar como desligado', async () => {
    await ligar();

    await consent.revoke('energy', DEPOIS);

    expect(await base.isEnabled()).toBe(false);
  });

  it('desligar baixa o flag e não apaga pesos nem consentimento', async () => {
    await ligar();
    await base.addWeight(72_500, AGORA, SAO_PAULO);

    await base.disable();

    expect(await base.isEnabled()).toBe(false);
    expect((await db.profile.get('singleton'))?.energyEnabled).not.toBe(true);
    expect(await db.weightLogs.count()).toBe(1);
    expect(await db.consentRecords.count()).toBe(1);
  });

  it('registrar peso com o Balanço desligado é recusado e nada é gravado', async () => {
    await expect(base.addWeight(72_500, AGORA, SAO_PAULO)).rejects.toThrow();

    expect(await db.weightLogs.count()).toBe(0);
  });
});

// ---- peso e medidas cifrados -------------------------------------------------------

describe('EnergyRepository: peso e medidas cifrados', () => {
  beforeEach(ligar);

  it('addWeight devolve o registro com o dia local calculado pelo fuso', async () => {
    // 01:30 UTC do dia 16 = 22:30 do dia 15 em São Paulo.
    const log = await base.addWeight(72_500, '2026-12-16T01:30:00.000Z', SAO_PAULO);

    expect(log).toMatchObject({
      weightGrams: 72_500,
      recordedAtUtc: '2026-12-16T01:30:00.000Z',
      localDate: ONTEM,
      timeZoneId: SAO_PAULO,
    });
    expect(typeof log.id).toBe('string');
  });

  it('listWeights decifra e devolve os pesos gravados', async () => {
    await base.addWeight(72_500, '2026-12-10T10:00:00.000Z', SAO_PAULO);
    await base.addWeight(71_800, AGORA, SAO_PAULO);

    const pesos = (await base.listWeights()).map((w) => w.weightGrams).sort();

    expect(pesos).toEqual([71_800, 72_500]);
  });

  it('a leitura crua da tabela de pesos não contém o valor', async () => {
    await base.addWeight(72_537, AGORA, SAO_PAULO);

    const crus = await db.weightLogs.toArray();
    expect(crus).toHaveLength(1);
    expect(crus[0]).not.toHaveProperty('weightGrams');
    expect(crus[0]?.weightGramsEnc).toBeDefined();
    expect(JSON.stringify(crus)).not.toContain('72537');
  });

  it('peso zero ou negativo é recusado', async () => {
    await expect(base.addWeight(0, AGORA, SAO_PAULO)).rejects.toThrow();
    await expect(base.addWeight(-1_000, AGORA, SAO_PAULO)).rejects.toThrow();

    expect(await db.weightLogs.count()).toBe(0);
  });

  it('removeWeight apaga só o registro indicado', async () => {
    const a = await base.addWeight(72_500, '2026-12-10T10:00:00.000Z', SAO_PAULO);
    await base.addWeight(71_800, AGORA, SAO_PAULO);

    await base.removeWeight(a.id);

    expect((await base.listWeights()).map((w) => w.weightGrams)).toEqual([71_800]);
  });

  it('a leitura crua da tabela de perfis não contém altura, ano, sexo nem nível de atividade', async () => {
    await base.saveProfile({ ...PERFIL_COMPLETO, heightCm: 178, birthYear: 1987 }, AGORA);

    const crus = await db.energyProfiles.toArray();
    expect(crus).toHaveLength(1);
    expect(crus[0]?.effectiveFrom).toBe(PERFIL_COMPLETO.effectiveFrom);
    for (const campo of ['heightCm', 'birthYear', 'sex', 'activityLevel', 'trainingIntensity']) {
      expect(crus[0]).not.toHaveProperty(campo);
    }
    const texto = JSON.stringify(crus);
    for (const segredo of ['heightCm', '1987', 'female', 'mostly_sitting', 'moderate']) {
      expect(texto).not.toContain(segredo);
    }
  });

  it('saveProfile decifra de volta em currentProfile', async () => {
    const salvo = await base.saveProfile(PERFIL_COMPLETO, AGORA);

    expect(salvo).toMatchObject({ ...PERFIL_COMPLETO, createdAtUtc: AGORA });
    expect(await base.currentProfile(HOJE)).toEqual(salvo);
  });
});

// ---- perfil com histórico ------------------------------------------------------------

describe('EnergyRepository: perfil com histórico por effectiveFrom', () => {
  beforeEach(ligar);

  it('sem perfil, currentProfile devolve undefined', async () => {
    expect(await base.currentProfile(HOJE)).toBeUndefined();
  });

  it('perfil que só vale a partir de amanhã não é o vigente hoje', async () => {
    await base.saveProfile({ ...PERFIL_COMPLETO, effectiveFrom: '2026-12-17' }, AGORA);

    expect(await base.currentProfile(HOJE)).toBeUndefined();
  });

  it('trocar o fator hoje não muda o dia de ontem', async () => {
    await base.addWeight(70_000, '2026-12-01T12:00:00.000Z', SAO_PAULO);
    await base.saveProfile(PERFIL_COMPLETO, '2026-12-01T12:00:00.000Z');
    await base.saveProfile({ ...PERFIL_COMPLETO, effectiveFrom: HOJE, activityLevel: 'physical_work' }, AGORA);

    expect((await base.currentProfile(ONTEM))?.activityLevel).toBe('mostly_sitting');
    expect((await base.currentProfile(HOJE))?.activityLevel).toBe('physical_work');

    const ontem = await repo.day(ONTEM);
    const hoje = await repo.day(HOJE);
    expect(ontem.estimate.ok && ontem.estimate.activityFactor).toBe(ACTIVITY_FACTORS.mostly_sitting);
    expect(hoje.estimate.ok && hoje.estimate.activityFactor).toBe(ACTIVITY_FACTORS.physical_work);
  });

  it('salvar de novo com o mesmo effectiveFrom: vale o mais recente', async () => {
    await base.saveProfile(PERFIL_COMPLETO, AGORA);
    await base.saveProfile({ ...PERFIL_COMPLETO, activityLevel: 'standing_walking' }, DEPOIS);

    expect((await base.currentProfile(HOJE))?.activityLevel).toBe('standing_walking');
  });
});

// ---- day() ----------------------------------------------------------------------------

describe('EnergyRepository.day: junta ingestão, treinos, peso e dia completo', () => {
  beforeEach(async () => {
    await ligar();
    await catalogo();
    await base.saveProfile(PERFIL_COMPLETO, '2026-12-01T12:00:00.000Z');
  });

  it('dia sem refeição: sem intakeKcal e balanço "ingestão incompleta"', async () => {
    await base.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);

    const dia = await repo.day(HOJE);

    expect(dia.localDate).toBe(HOJE);
    expect(dia.intakeKcal).toBeUndefined();
    expect(dia.balance).toEqual({ status: 'incomplete_intake' });
  });

  it('soma a ingestão informada só do dia local pedido', async () => {
    await base.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    await comer(HOJE, 600);
    await comer(HOJE, 900);
    await comer(ONTEM, 2_000);

    const dia = await repo.day(HOJE);

    expect(dia.intakeKcal).toBe(1_500);
    expect(dia.balance.status).toBe('estimate');
  });

  it('usa o peso vigente (o último registrado até o dia) na estimativa', async () => {
    await base.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    await base.addWeight(90_000, '2026-12-20T12:00:00.000Z', SAO_PAULO);

    const dia = await repo.day(HOJE);

    expect(dia.estimate.ok).toBe(true);
    if (!dia.estimate.ok) return;
    // Mifflin-St Jeor feminino, 70 kg, 178 cm, 35 anos.
    expect(dia.estimate.reeKcal).toBeCloseTo(10 * 70 + 6.25 * 178 - 5 * 35 - 161, 6);
  });

  it('weightKg só aparece no dia em que houve pesagem', async () => {
    await base.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    await base.addWeight(70_400, meioDia(HOJE), SAO_PAULO);

    expect((await repo.day(HOJE)).weightKg).toBeCloseTo(70.4, 6);
    expect((await repo.day(ONTEM)).weightKg).toBeUndefined();
  });

  it('sem peso nem perfil completo, a estimativa diz o que falta', async () => {
    await base.saveProfile({ effectiveFrom: '2026-12-02', trainingIntensity: 'moderate' }, AGORA);

    const dia = await repo.day(HOJE);

    expect(dia.estimate.ok).toBe(false);
    if (dia.estimate.ok) return;
    expect(dia.estimate.missing).toEqual(expect.arrayContaining(['weight', 'height', 'birthYear', 'sex', 'activityLevel']));
    expect(dia.estimate.modelVersion).toBe(ENERGY_MODEL_VERSION);
  });

  it('intakeComplete reflete a marca explícita de nutritionDays', async () => {
    await base.addWeight(70_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    await comer(HOJE, 1_500);
    await comer(ONTEM, 1_800);

    expect((await repo.day(HOJE)).intakeComplete).toBe(false);

    await nutricao.markDayComplete(HOJE, true, AGORA);
    await nutricao.markDayComplete(ONTEM, false, AGORA);

    expect((await repo.day(HOJE)).intakeComplete).toBe(true);
    expect((await repo.day(ONTEM)).intakeComplete).toBe(false);
  });

  it('só treinos CONCLUÍDOS entram (pulado, descartado e em andamento ficam fora)', async () => {
    await base.addWeight(80_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    const series = (inicio: string): SerieSimples[] => [
      { exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: `${inicio}:00.000Z` },
    ];
    const concluido = await sessao('completed', '2026-12-16T10:00:00.000Z', '2026-12-16T11:00:00.000Z', series('2026-12-16T10:05'));
    await sessao('skipped', '2026-12-16T12:00:00.000Z', '2026-12-16T12:00:00.000Z', []);
    await sessao('discarded', '2026-12-16T13:00:00.000Z', '2026-12-16T14:00:00.000Z', series('2026-12-16T13:05'));
    await sessao('in_progress', '2026-12-16T18:00:00.000Z', '2026-12-16T19:00:00.000Z', series('2026-12-16T18:05'));

    const dia = await repo.day(HOJE);

    expect(dia.trainings.map((t) => t.sessionId)).toEqual([concluido]);
  });

  it('o gasto do treino vem de trainingSessionEnergy (séries, reps, carga, descanso), não do MET × duração', async () => {
    await base.addWeight(80_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    const series: SerieSimples[] = [
      { exerciseId: SUPINO, loadGrams: 20_000, reps: 12, isWarmup: true, loggedAtUtc: '2026-12-16T10:02:00.000Z' },
      { exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T10:05:00.000Z' },
      // 10 min de "celular": o descanso conta no máximo 2 × 60 s.
      { exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T10:15:00.000Z' },
      { exerciseId: AGACHAMENTO, loadGrams: 60_000, reps: 8, rir: 1, loggedAtUtc: '2026-12-16T10:18:00.000Z' },
    ];
    // Sessão de 2 h: o modelo antigo daria (5 − 1) × 80 × 2 = 640 kcal.
    const id = await sessao('completed', '2026-12-16T10:00:00.000Z', '2026-12-16T12:00:00.000Z', series);

    const dia = await repo.day(HOJE);
    const esperadoSessao = esperado(series, 80, { [SUPINO]: E1RM_ALTO, [AGACHAMENTO]: E1RM_ALTO });

    expect(dia.trainings).toHaveLength(1);
    const treino = dia.trainings[0];
    expect(treino?.sessionId).toBe(id);
    expect(treino?.energy.workSeconds).toBeCloseTo(esperadoSessao.workSeconds, 6);
    expect(treino?.energy.restSeconds).toBeCloseTo(esperadoSessao.restSeconds, 6);
    expect(treino?.energy.volumeGramReps).toBe(esperadoSessao.volumeGramReps);
    expect(treino?.energy.kcal.point).toBeCloseTo(esperadoSessao.kcal.point, 6);
    expect(treino?.energy.modelVersion).toBe(ENERGY_MODEL_VERSION);

    expect(dia.estimate.ok).toBe(true);
    if (!dia.estimate.ok) return;
    expect(dia.estimate.trainingNetKcal).toBeCloseTo(esperadoSessao.kcal.point, 6);
    const duracaoTotal = trainingNetKcal(TRAINING_MET.moderate.met, 80, 2 * 3600);
    expect(Math.abs(dia.estimate.trainingNetKcal - duracaoTotal)).toBeGreaterThan(100);
  });

  it('a faixa do gasto do dia soma REE × fator ±10% e a faixa do treino (±25%)', async () => {
    await base.addWeight(80_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    const series: SerieSimples[] = [
      { exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T10:05:00.000Z' },
      { exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T10:07:00.000Z' },
    ];
    await sessao('completed', '2026-12-16T10:00:00.000Z', '2026-12-16T10:30:00.000Z', series);
    await comer(HOJE, 2_000);

    const dia = await repo.day(HOJE);
    const sessaoEsperada = esperado(series, 80, { [SUPINO]: E1RM_ALTO });

    expect(dia.estimate.ok).toBe(true);
    if (!dia.estimate.ok) return;
    const diario = dia.estimate.reeKcal * dia.estimate.activityFactor;
    expect(dia.estimate.expenditure.min).toBeCloseTo(diario * (1 - REE_MARGIN) + sessaoEsperada.kcal.min, 6);
    expect(dia.estimate.expenditure.max).toBeCloseTo(diario * (1 + REE_MARGIN) + sessaoEsperada.kcal.max, 6);
    expect(dia.balance).toMatchObject({ status: 'estimate', intakeKcal: 2_000, modelVersion: ENERGY_MODEL_VERSION });
  });

  it('soma os treinos concluídos do dia', async () => {
    await base.addWeight(80_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);
    const manha: SerieSimples[] = [{ exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T10:05:00.000Z' }];
    const tarde: SerieSimples[] = [{ exerciseId: AGACHAMENTO, loadGrams: 60_000, reps: 8, loggedAtUtc: '2026-12-16T19:05:00.000Z' }];
    await sessao('completed', '2026-12-16T10:00:00.000Z', '2026-12-16T10:30:00.000Z', manha);
    await sessao('completed', '2026-12-16T19:00:00.000Z', '2026-12-16T19:30:00.000Z', tarde);

    const dia = await repo.day(HOJE);
    const total =
      esperado(manha, 80, { [SUPINO]: E1RM_ALTO }).kcal.point + esperado(tarde, 80, { [AGACHAMENTO]: E1RM_ALTO }).kcal.point;

    expect(dia.trainings).toHaveLength(2);
    expect(dia.estimate.ok && dia.estimate.trainingNetKcal).toBeCloseTo(total, 6);
  });

  it('o treino pertence ao dia local do início, pelo fuso do perfil', async () => {
    await base.addWeight(80_000, '2026-12-01T12:00:00.000Z', SAO_PAULO);
    // 01:00 UTC do dia 16 = 22:00 do dia 15 em São Paulo.
    const series: SerieSimples[] = [{ exerciseId: SUPINO, loadGrams: 50_000, reps: 10, loggedAtUtc: '2026-12-16T01:05:00.000Z' }];
    const id = await sessao('completed', '2026-12-16T01:00:00.000Z', '2026-12-16T01:40:00.000Z', series);

    expect((await repo.day(ONTEM)).trainings.map((t) => t.sessionId)).toEqual([id]);
    expect((await repo.day(HOJE)).trainings).toEqual([]);
  });

  it('o e1RM vem do histórico de séries: uma carga leve perto do recorde antigo não é vigorosa', async () => {
    await base.addWeight(80_000, '2026-12-01T12:00:00.000Z', SAO_PAULO);
    // Recorde antigo: 120 kg × 5 (e1RM bem acima de 100 kg por qualquer fórmula usual).
    await sessao('completed', '2026-12-10T10:00:00.000Z', '2026-12-10T11:00:00.000Z', [
      { exerciseId: SUPINO, loadGrams: 120_000, reps: 5, loggedAtUtc: '2026-12-10T10:10:00.000Z' },
    ]);
    // Hoje: 80 kg × 3, sem RIR. Pela própria série seria ≥ 80% do e1RM (vigorosa);
    // pelo histórico (≈ 140 kg), fica moderada.
    const hoje: SerieSimples[] = [{ exerciseId: SUPINO, loadGrams: 80_000, reps: 3, loggedAtUtc: '2026-12-16T10:05:00.000Z' }];
    await sessao('completed', '2026-12-16T10:00:00.000Z', '2026-12-16T10:30:00.000Z', hoje);

    const dia = await repo.day(HOJE);
    const moderada = esperado(hoje, 80, { [SUPINO]: E1RM_ALTO }).kcal.point;
    // e1RM só da própria série (80 kg × 3 ≈ 88 kg): 80 kg ≥ 80% ⇒ vigorosa.
    const vigorosa = esperado(hoje, 80, { [SUPINO]: 88_000 }).kcal.point;
    expect(moderada).not.toBeCloseTo(vigorosa, 3);

    expect(dia.trainings[0]?.energy.kcal.point).toBeCloseTo(moderada, 6);
  });

  it('a estimativa do dia leva a modelVersion', async () => {
    await base.addWeight(80_000, '2026-12-10T12:00:00.000Z', SAO_PAULO);

    const dia = await repo.day(HOJE);

    expect(dia.estimate.modelVersion).toBe(ENERGY_MODEL_VERSION);
  });
});

// ---- history() ---------------------------------------------------------------------------

describe('EnergyRepository.history: 7 e 30 dias', () => {
  beforeEach(async () => {
    await ligar();
    await base.saveProfile({ ...PERFIL_COMPLETO, effectiveFrom: '2026-10-01' }, '2026-10-01T12:00:00.000Z');
  });

  it('7 dias: um dia por data, do mais antigo ao mais novo, terminando hoje', async () => {
    const dias = await repo.history(HOJE, 7);

    expect(dias.map((d) => d.localDate)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ]);
  });

  it('30 dias: 30 datas distintas e consecutivas, atravessando o mês', async () => {
    const dias = await repo.history(HOJE, 30);

    expect(dias).toHaveLength(30);
    expect(new Set(dias.map((d) => d.localDate)).size).toBe(30);
    expect(dias[0]?.localDate).toBe('2026-11-17');
    expect(dias[29]?.localDate).toBe(HOJE);
  });

  it('peso só nos dias com registro; os outros usam o peso vigente na estimativa', async () => {
    await base.addWeight(70_000, meioDia('2026-12-11'), SAO_PAULO);
    await base.addWeight(69_600, meioDia('2026-12-14'), SAO_PAULO);

    const dias = await repo.history(HOJE, 7);
    const comPeso = dias.filter((d) => d.weightKg !== undefined).map((d) => [d.localDate, d.weightKg]);

    expect(comPeso).toEqual([
      ['2026-12-11', 70],
      ['2026-12-14', 69.6],
    ]);
    expect(dias[0]?.estimate.ok).toBe(false); // dia 10: ainda sem nenhuma pesagem
    expect(dias[2]?.estimate.ok).toBe(true); // dia 12: usa a pesagem do dia 11
  });

  it('cada estimativa e cada balanço calculado levam a modelVersion', async () => {
    await base.addWeight(70_000, meioDia('2026-12-01'), SAO_PAULO);
    await comer('2026-12-13', 1_900);

    const dias = await repo.history(HOJE, 30);

    for (const d of dias) expect(d.estimate.modelVersion).toBe(ENERGY_MODEL_VERSION);
    const comBalanco = dias.filter((d) => d.balance.status === 'estimate');
    expect(comBalanco.map((d) => d.localDate)).toEqual(['2026-12-13']);
    expect(comBalanco[0]?.balance).toMatchObject({ modelVersion: ENERGY_MODEL_VERSION, intakeKcal: 1_900 });
  });

  it('o histórico é o mesmo que day() dia a dia', async () => {
    await base.addWeight(70_000, meioDia('2026-12-11'), SAO_PAULO);
    await comer('2026-12-12', 2_100);
    await nutricao.markDayComplete('2026-12-12', true, AGORA);

    const dias = await repo.history(HOJE, 7);

    for (const d of dias) expect(d).toEqual(await repo.day(d.localDate));
  });
});
