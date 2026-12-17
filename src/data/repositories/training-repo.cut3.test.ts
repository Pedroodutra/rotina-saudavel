import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExerciseDefinition } from '../../domain/training/types';
import { RotinaDB } from '../db';
import { INITIAL_EXERCISES } from '../seed/exercises';
import { EXTENDED_EXERCISES } from '../seed/exercises-extended';
import { TrainingRepository } from './training-repo';

/**
 * T-309 (H19, D3-6): `ensureFullCatalog` semeia os 12 iniciais + o catálogo
 * ampliado pelo mesmo mecanismo de ids estáveis: idempotente, não desarquiva,
 * não sobrescreve e não toca nos exercícios próprios. `ensureCatalog` continua
 * semeando só os 12.
 */

const AGORA = '2026-12-17T10:00:00.000Z';
const TODOS_IDS = [...INITIAL_EXERCISES, ...EXTENDED_EXERCISES].map((e) => e.id).sort();

let db: RotinaDB;
let repo: TrainingRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-treino-c3-${crypto.randomUUID()}`);
  repo = new TrainingRepository(db);
});

afterEach(async () => {
  await db.delete();
});

function proprio(): ExerciseDefinition {
  return {
    id: 'meu-exercicio',
    name: 'Remada no elástico da varanda',
    instructions: 'Puxe o elástico até a cintura.',
    primaryGroup: 'costas',
    equipment: 'elástico',
    trackingMode: 'bodyweight_reps',
    builtIn: false,
  };
}

function primeiroAmpliado(): ExerciseDefinition {
  const e = EXTENDED_EXERCISES[0];
  if (!e) throw new Error('EXTENDED_EXERCISES vazio');
  return e;
}

describe('TrainingRepository.ensureFullCatalog', () => {
  it('num banco vazio, semeia os 12 iniciais e todo o catálogo ampliado', async () => {
    await repo.ensureFullCatalog();
    const ids = (await db.exercises.toCollection().primaryKeys()).map(String).sort();
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    expect(ids).toEqual(TODOS_IDS);
  });

  it('é idempotente: chamar duas vezes não duplica', async () => {
    await repo.ensureFullCatalog();
    await repo.ensureFullCatalog();
    expect(await db.exercises.count()).toBe(INITIAL_EXERCISES.length + EXTENDED_EXERCISES.length);
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
  });

  it('quem já tem os 12 (atualização) ganha só os novos, sem duplicar', async () => {
    await repo.ensureCatalog();
    await repo.ensureFullCatalog();
    const ids = (await db.exercises.toCollection().primaryKeys()).map(String).sort();
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    expect(ids).toEqual(TODOS_IDS);
  });

  it('os exercícios novos entram com grupo e equipamento do catálogo', async () => {
    await repo.ensureFullCatalog();
    const e = primeiroAmpliado();
    expect(await db.exercises.get(e.id)).toEqual(e);
  });

  it('não reescreve os registros já gravados dos 12 iniciais', async () => {
    await repo.ensureCatalog();
    const antes = await db.exercises.bulkGet(INITIAL_EXERCISES.map((e) => e.id));
    await repo.ensureFullCatalog();
    expect(await db.exercises.bulkGet(INITIAL_EXERCISES.map((e) => e.id))).toEqual(antes);
    expect(await db.exercises.count()).toBeGreaterThan(INITIAL_EXERCISES.length);
  });

  it('não sobrescreve um exercício do catálogo que a pessoa editou', async () => {
    const e = primeiroAmpliado();
    await db.exercises.put({ ...e, name: 'Meu nome para este exercício' });
    await repo.ensureFullCatalog();
    expect((await db.exercises.get(e.id))?.name).toBe('Meu nome para este exercício');
  });

  it('não desarquiva um exercício do catálogo ampliado arquivado pela pessoa', async () => {
    await repo.ensureFullCatalog();
    const e = primeiroAmpliado();
    await db.exercises.update(e.id, { archivedAt: AGORA });
    await repo.ensureFullCatalog();
    expect((await db.exercises.get(e.id))?.archivedAt).toBe(AGORA);
  });

  it('não desarquiva um dos 12 iniciais arquivado pela pessoa', async () => {
    await repo.ensureCatalog();
    const inicial = INITIAL_EXERCISES[0];
    if (!inicial) throw new Error('catálogo inicial vazio');
    await db.exercises.update(inicial.id, { archivedAt: AGORA });
    await repo.ensureFullCatalog();
    expect((await db.exercises.get(inicial.id))?.archivedAt).toBe(AGORA);
  });

  it('mantém os exercícios próprios', async () => {
    await repo.saveExercise(proprio());
    await repo.ensureFullCatalog();
    expect(await db.exercises.get('meu-exercicio')).toEqual(proprio());
    expect(await db.exercises.count()).toBe(INITIAL_EXERCISES.length + EXTENDED_EXERCISES.length + 1);
  });
});

describe('TrainingRepository.ensureCatalog continua como antes', () => {
  it('semeia só os 12 iniciais, nenhum do catálogo ampliado', async () => {
    await repo.ensureCatalog();
    const ids = (await db.exercises.toCollection().primaryKeys()).map(String).sort();
    expect(ids).toEqual(INITIAL_EXERCISES.map((e) => e.id).sort());
  });

  it('depois do catálogo completo, ensureCatalog não apaga os ampliados', async () => {
    await repo.ensureFullCatalog();
    await repo.ensureCatalog();
    expect(await db.exercises.count()).toBe(INITIAL_EXERCISES.length + EXTENDED_EXERCISES.length);
  });
});
