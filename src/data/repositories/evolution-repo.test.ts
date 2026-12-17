import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { E1RM_FORMULA_VERSION, estimateE1rm } from '../../domain/evolution';
import type { SetLog, TrackingMode, WorkoutSession } from '../../domain/training/types';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import { createDataLayer, type DataLayer } from '..';
import { ALL_DATA_TABLES, RotinaDB } from '../db';

/**
 * T-326 (H25): `EvolutionRepository` só lê.
 * Contratos inferidos:
 * - Força: séries de sessões CONCLUÍDAS ou em andamento; sessões descartadas ou
 *   puladas não contam. O dia é o local no fuso do perfil.
 * - `strengthExercises()`: exercícios com ao menos uma série de trabalho com carga e
 *   repetições, com o nome atual do catálogo, em ordem alfabética.
 * - `weight()`: `undefined` com o Balanço desligado; ligado, as séries por condição
 *   com os pesos já decifrados.
 * - `consistency(from, to)`: treinos concluídos pela data local do fim; água do dia
 *   pelo total de `waterLogs` no fuso do perfil.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const SUPINO_ID = 'cat-supino-reto-halteres';
const SUPINO = 'Supino reto com halteres';
const AGACHAMENTO_ID = 'cat-agachamento-goblet';
const FLEXAO_ID = 'cat-flexao-de-bracos';

/** Meio-dia em São Paulo (UTC−3) numa data local → UTC. */
function meioDia(data: LocalDate): IsoUtc {
  return `${data}T15:00:00.000Z`;
}

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-evolucao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-09-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
  await data.training.ensureCatalog();
});

afterEach(async () => {
  await db.delete();
  await data.eventQueue.delete();
});

async function sessao(dia: LocalDate, status: WorkoutSession['status'] = 'completed', fim: IsoUtc = meioDia(dia)): Promise<string> {
  const id = `sessao-${crypto.randomUUID()}`;
  const s: WorkoutSession = {
    id,
    planId: 'plano',
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `ocorrencia-${id}`,
    status,
    startedAtUtc: meioDia(dia),
  };
  if (status !== 'in_progress') s.endedAtUtc = fim;
  await db.workoutSessions.add(s);
  return id;
}

let indice = 0;
async function serie(
  sessionId: string,
  quando: IsoUtc,
  exerciseId: string,
  loadGrams: number | undefined,
  reps: number,
  extra: Partial<SetLog> = {},
): Promise<void> {
  indice += 1;
  const mode: TrackingMode = loadGrams === undefined ? 'bodyweight_reps' : 'weight_reps';
  const s: SetLog = {
    id: `s-${indice}`,
    sessionId,
    exerciseId,
    exerciseNameSnapshot: exerciseId,
    trackingModeSnapshot: mode,
    setIndex: indice,
    reps,
    isWarmup: false,
    loggedAtUtc: quando,
    ...extra,
  };
  if (loadGrams !== undefined) s.loadGrams = loadGrams;
  await db.setLogs.add(s);
}

/** Aceite H25: supino 40 kg × 10 em 01/10 e 50 kg × 8 em 26/11. */
async function aceiteSupino(): Promise<void> {
  await serie(await sessao('2026-10-01'), meioDia('2026-10-01'), SUPINO_ID, 40_000, 10);
  await serie(await sessao('2026-11-26'), meioDia('2026-11-26'), SUPINO_ID, 50_000, 8);
}

async function fotografar(): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of ALL_DATA_TABLES) foto[t] = await db.table(t).toArray();
  return foto;
}

describe('Força', () => {
  it('aceite H25: Supino com as duas marcas, em ordem de data', async () => {
    await aceiteSupino();
    const marcas = await data.evolution.strength(SUPINO_ID);
    expect(marcas.map(({ date, loadGrams, reps }) => ({ date, loadGrams, reps }))).toEqual([
      { date: '2026-10-01', loadGrams: 40_000, reps: 10 },
      { date: '2026-11-26', loadGrams: 50_000, reps: 8 },
    ]);
  });

  it('aceite H25: cada marca traz a força estimada e a versão da fórmula', async () => {
    await aceiteSupino();
    const [a, b] = await data.evolution.strength(SUPINO_ID);
    expect(a).toMatchObject({ ...estimateE1rm(40_000, 10), formulaVersion: E1RM_FORMULA_VERSION });
    expect(b).toMatchObject({ ...estimateE1rm(50_000, 8), formulaVersion: E1RM_FORMULA_VERSION });
  });

  it('o dia da marca é o local do fuso do perfil', async () => {
    // 22:00 de 01/10 em São Paulo = 01:00 UTC de 02/10.
    await serie(await sessao('2026-10-01'), '2026-10-02T01:00:00.000Z', SUPINO_ID, 40_000, 10);
    expect((await data.evolution.strength(SUPINO_ID))[0]?.date).toBe('2026-10-01');
  });

  it('séries de sessão descartada não contam', async () => {
    await serie(await sessao('2026-10-01', 'discarded'), meioDia('2026-10-01'), SUPINO_ID, 40_000, 10);
    expect(await data.evolution.strength(SUPINO_ID)).toEqual([]);
  });

  it('exercício sem séries ⇒ nenhuma marca', async () => {
    expect(await data.evolution.strength(SUPINO_ID)).toEqual([]);
  });

  it('lista os exercícios com séries de carga × repetições, pelo nome do catálogo', async () => {
    await aceiteSupino();
    await serie(await sessao('2026-10-02'), meioDia('2026-10-02'), AGACHAMENTO_ID, 20_000, 12);
    expect(await data.evolution.strengthExercises()).toEqual([
      { exerciseId: AGACHAMENTO_ID, name: 'Agachamento segurando halter' },
      { exerciseId: SUPINO_ID, name: SUPINO },
    ]);
  });

  it('exercício só com séries de peso do corpo não entra na lista', async () => {
    await serie(await sessao('2026-10-02'), meioDia('2026-10-02'), FLEXAO_ID, undefined, 15);
    expect(await data.evolution.strengthExercises()).toEqual([]);
  });

  it('exercício só com aquecimento não entra na lista', async () => {
    await serie(await sessao('2026-10-02'), meioDia('2026-10-02'), SUPINO_ID, 20_000, 15, { isWarmup: true });
    expect(await data.evolution.strengthExercises()).toEqual([]);
  });
});

describe('Peso', () => {
  it('com o Balanço desligado ⇒ undefined', async () => {
    expect(await data.evolution.weight()).toBeUndefined();
  });

  it('com o Balanço ligado, séries por condição com o peso decifrado', async () => {
    await data.energy.enable('2026-10-01T10:00:00.000Z');
    await data.energy.addWeight(80_000, meioDia('2026-12-01'), SP, 'fasting');
    await data.energy.addWeight(81_000, meioDia('2026-12-03'), SP, 'fasting');
    await data.energy.addWeight(82_000, meioDia('2026-12-02'), SP, 'post_workout');
    expect(await data.evolution.weight()).toEqual({
      fasting: [
        { date: '2026-12-01', weightGrams: 80_000, movingAverageGrams: 80_000 },
        { date: '2026-12-03', weightGrams: 81_000, movingAverageGrams: 80_500 },
      ],
      post_workout: [{ date: '2026-12-02', weightGrams: 82_000, movingAverageGrams: 82_000 }],
    });
  });

  it('desligar o Balanço esconde o Peso de novo', async () => {
    await data.energy.enable('2026-10-01T10:00:00.000Z');
    await data.energy.addWeight(80_000, meioDia('2026-12-01'), SP, 'fasting');
    await data.energy.disable();
    expect(await data.evolution.weight()).toBeUndefined();
  });
});

describe('Constância', () => {
  it('treinos concluídos por semana (pulados e descartados não contam)', async () => {
    await sessao('2026-11-30');
    await sessao('2026-12-02');
    await sessao('2026-12-03', 'skipped');
    await sessao('2026-12-04', 'discarded');
    await sessao('2026-12-09');
    const semanas = await data.evolution.consistency('2026-11-30', '2026-12-13');
    expect(semanas.map((s) => [s.weekStart, s.workoutsDone])).toEqual([
      ['2026-11-30', 2],
      ['2026-12-07', 1],
    ]);
  });

  it('o treino conta na data local do fim, no fuso do perfil', async () => {
    // Fim às 23:30 de domingo 06/12 em São Paulo = 02:30 UTC de segunda 07/12.
    await sessao('2026-12-06', 'completed', '2026-12-07T02:30:00.000Z');
    const semanas = await data.evolution.consistency('2026-11-30', '2026-12-13');
    expect(semanas.map((s) => s.workoutsDone)).toEqual([1, 0]);
  });

  it('água média da semana pelos totais do dia', async () => {
    await data.water.addLog({ amountMl: 1_500, occurredAtUtc: meioDia('2026-11-30'), timeZoneId: SP, source: 'manual' });
    await data.water.addLog({ amountMl: 500, occurredAtUtc: '2026-11-30T20:00:00.000Z', timeZoneId: SP, source: 'manual' });
    await data.water.addLog({ amountMl: 1_000, occurredAtUtc: meioDia('2026-12-01'), timeZoneId: SP, source: 'manual' });
    const [semana] = await data.evolution.consistency('2026-11-30', '2026-12-06');
    expect(semana?.averageWaterMl).toBe(1_500);
  });

  it('data inválida ⇒ rejeita', async () => {
    const erro = await data.evolution.consistency('30/11/2026', '2026-12-06').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).not.toMatch(/não implementado/);
  });
});

describe('só leitura', () => {
  it('nenhuma consulta grava nada', async () => {
    await aceiteSupino();
    await data.energy.enable('2026-10-01T10:00:00.000Z');
    await data.energy.addWeight(80_000, meioDia('2026-12-01'), SP, 'fasting');
    const antes = await fotografar();
    await data.evolution.strengthExercises();
    await data.evolution.strength(SUPINO_ID);
    await data.evolution.weight();
    await data.evolution.consistency('2026-09-28', '2026-12-13');
    expect(await fotografar()).toEqual(antes);
  });
});
