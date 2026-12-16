import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Weekday } from '../../domain/types';
import { initialQueueState, nextTrainingOccurrence } from '../../domain/training/queue';
import { suggestLastValues } from '../../domain/training/sets';
import type {
  ExerciseDefinition,
  SetLog,
  TrainingOccurrence,
  TrainingPlan,
} from '../../domain/training/types';
import { RotinaDB } from '../db';
import { INITIAL_EXERCISES } from '../seed/exercises';
import { TrainingRepository } from './training-repo';

// Calendário de referência (dez/2026): 16 = quarta, 17 = quinta, 18 = sexta.
const HOJE = '2026-12-16';
const AGORA = '2026-12-16T10:00:00.000Z';
const DEPOIS = '2026-12-16T11:00:00.000Z';
const SEG_QUA_SEX: Weekday[] = [1, 3, 5];

let contadorBanco = 0;
let db: RotinaDB;
let repo: TrainingRepository;

beforeEach(() => {
  // IDBFactory isolado por teste: nenhum dado vaza entre testes.
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  db = new RotinaDB(`teste-treino-${contadorBanco}`);
  repo = new TrainingRepository(db);
});

afterEach(() => {
  db.close();
});

function planoABC(overrides: Partial<TrainingPlan> = {}): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    days: [
      { id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'supino', plannedSets: 3, repMin: 8, repMax: 12 }] },
      { id: 'dia-b', label: 'B', exercises: [] },
      { id: 'dia-c', label: 'C', exercises: [] },
    ],
    allowedWeekdays: SEG_QUA_SEX,
    isActive: true,
    ...overrides,
  };
}

function exercicioProprio(overrides: Partial<ExerciseDefinition> = {}): ExerciseDefinition {
  return {
    id: 'meu-exercicio',
    name: 'Remada no elástico da varanda',
    instructions: 'Puxe o elástico até a cintura, cotovelos junto ao corpo.',
    primaryGroup: 'costas',
    equipment: 'elástico',
    trackingMode: 'bodyweight_reps',
    builtIn: false,
    ...overrides,
  };
}

function serie(overrides: Partial<Omit<SetLog, 'id'>> = {}): Omit<SetLog, 'id'> {
  return {
    sessionId: 'sessao-x',
    exerciseId: 'supino',
    exerciseNameSnapshot: 'Supino reto',
    trackingModeSnapshot: 'weight_reps',
    setIndex: 1,
    loadGrams: 40000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: AGORA,
    ...overrides,
  };
}

async function ocorrenciaObrigatoria(today = HOJE): Promise<TrainingOccurrence> {
  const occ = await repo.nextOccurrence(today);
  if (!occ) throw new Error('esperava uma ocorrência de treino');
  return occ;
}

async function comPlanoSalvo(plan = planoABC()): Promise<TrainingOccurrence> {
  await repo.savePlan(plan);
  return ocorrenciaObrigatoria();
}

describe('TrainingRepository — catálogo inicial', () => {
  it('ensureCatalog semeia todo o catálogo inicial num banco vazio', async () => {
    await repo.ensureCatalog();
    const ids = (await repo.listExercises()).map((e) => e.id).sort();
    expect(ids).toEqual(INITIAL_EXERCISES.map((e) => e.id).sort());
  });

  it('ensureCatalog é idempotente: chamar duas vezes não duplica exercícios', async () => {
    await repo.ensureCatalog();
    await repo.ensureCatalog();
    expect(await db.exercises.count()).toBe(INITIAL_EXERCISES.length);
  });

  it('ensureCatalog não recria nem desarquiva exercício do catálogo arquivado pela pessoa', async () => {
    await repo.ensureCatalog();
    const primeiro = INITIAL_EXERCISES[0];
    if (!primeiro) throw new Error('catálogo vazio');
    await db.exercises.update(primeiro.id, { archivedAt: AGORA });
    await repo.ensureCatalog();
    expect((await db.exercises.get(primeiro.id))?.archivedAt).toBe(AGORA);
  });

  it('ensureCatalog não apaga exercícios próprios já gravados', async () => {
    await repo.ensureCatalog();
    await repo.saveExercise(exercicioProprio());
    await repo.ensureCatalog();
    expect(await db.exercises.get('meu-exercicio')).toMatchObject({ name: 'Remada no elástico da varanda' });
  });
});

describe('TrainingRepository — exercícios próprios', () => {
  it('saveExercise grava um exercício próprio que aparece em listExercises', async () => {
    await repo.saveExercise(exercicioProprio());
    expect(await repo.listExercises()).toEqual([exercicioProprio()]);
  });

  it('saveExercise com o mesmo id atualiza em vez de duplicar', async () => {
    await repo.saveExercise(exercicioProprio());
    await repo.saveExercise(exercicioProprio({ name: 'Remada com elástico' }));
    const lista = await repo.listExercises();
    expect(lista).toHaveLength(1);
    expect(lista[0]?.name).toBe('Remada com elástico');
  });
});

describe('TrainingRepository — plano ativo e revisão', () => {
  it('sem plano salvo, não há plano ativo', async () => {
    expect(await repo.getActivePlan()).toBeUndefined();
  });

  it('sem plano salvo, não há próxima ocorrência', async () => {
    expect(await repo.nextOccurrence(HOJE)).toBeNull();
  });

  it('savePlan de um plano ativo o torna o plano ativo', async () => {
    await repo.savePlan(planoABC());
    expect(await repo.getActivePlan()).toMatchObject({ id: 'plano-abc', revision: 1, isActive: true });
  });

  it('savePlan de um plano novo cria a fila apontando para o primeiro dia', async () => {
    await repo.savePlan(planoABC());
    expect(await db.trainingQueue.get('plano-abc')).toEqual(initialQueueState(planoABC()));
  });

  it('a próxima ocorrência do plano novo é a mesma calculada pelo domínio', async () => {
    const occ = await comPlanoSalvo();
    expect(occ).toEqual(nextTrainingOccurrence(planoABC(), initialQueueState(planoABC()), HOJE));
  });

  it('editar um plano já salvo incrementa a revisão', async () => {
    await repo.savePlan(planoABC());
    await repo.savePlan(planoABC({ name: 'ABC editado' }));
    expect(await repo.getActivePlan()).toMatchObject({ name: 'ABC editado', revision: 2 });
  });

  it('editar um plano não reinicia a fila', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', AGORA);
    await repo.savePlan(planoABC({ name: 'ABC editado' }));
    expect((await ocorrenciaObrigatoria()).dayId).toBe('dia-b');
  });

  it('salvar um segundo plano ativo desativa o anterior (só um plano ativo)', async () => {
    await repo.savePlan(planoABC());
    await repo.savePlan(planoABC({ id: 'plano-ab', name: 'AB' }));
    expect((await repo.getActivePlan())?.id).toBe('plano-ab');
    expect((await db.trainingPlans.get('plano-abc'))?.isActive).toBe(false);
  });

  it('a sessão guarda a revisão do plano do momento em que começou', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    await repo.savePlan(planoABC({ name: 'ABC editado' }));
    expect((await db.workoutSessions.get(sessao.id))?.planRevisionSnapshot).toBe(1);
  });
});

describe('TrainingRepository — sessão', () => {
  it('startSession grava uma sessão em andamento com os snapshots da ocorrência', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    expect(await db.workoutSessions.get(sessao.id)).toMatchObject({
      planId: 'plano-abc',
      planRevisionSnapshot: 1,
      dayId: 'dia-a',
      dayLabelSnapshot: 'A',
      occurrenceKey: occ.occurrenceKey,
      status: 'in_progress',
      startedAtUtc: AGORA,
    });
  });

  it('duplo toque em iniciar devolve a mesma sessão em andamento, sem criar outra', async () => {
    const occ = await comPlanoSalvo();
    const primeira = await repo.startSession(occ, AGORA);
    const segunda = await repo.startSession(occ, DEPOIS);
    expect(segunda.id).toBe(primeira.id);
    expect(await db.workoutSessions.count()).toBe(1);
  });

  it('iniciar uma sessão não avança a fila', async () => {
    const occ = await comPlanoSalvo();
    await repo.startSession(occ, AGORA);
    expect((await ocorrenciaObrigatoria()).occurrenceKey).toBe(occ.occurrenceKey);
  });

  it('sessão descartada não avança a fila', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    await db.workoutSessions.update(sessao.id, { status: 'discarded', endedAtUtc: DEPOIS });
    const depois = await ocorrenciaObrigatoria();
    expect(depois.occurrenceKey).toBe(occ.occurrenceKey);
    expect(depois.dayId).toBe('dia-a');
  });

  it('depois de descartar, iniciar de novo cria uma sessão nova em andamento', async () => {
    const occ = await comPlanoSalvo();
    const descartada = await repo.startSession(occ, AGORA);
    await db.workoutSessions.update(descartada.id, { status: 'discarded', endedAtUtc: DEPOIS });
    const nova = await repo.startSession(occ, DEPOIS);
    expect(nova.id).not.toBe(descartada.id);
    expect(nova.status).toBe('in_progress');
  });
});

describe('TrainingRepository — concluir ou pular', () => {
  it('concluir fecha a sessão em andamento como completed, com horário de término', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    expect(await db.workoutSessions.get(sessao.id)).toMatchObject({ status: 'completed', endedAtUtc: DEPOIS });
  });

  it('concluir avança a fila para o próximo dia', async () => {
    const occ = await comPlanoSalvo();
    await repo.startSession(occ, AGORA);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const proxima = await ocorrenciaObrigatoria();
    expect(proxima.dayId).toBe('dia-b');
    expect(proxima.occurrenceKey).not.toBe(occ.occurrenceKey);
  });

  it('pular sem ter iniciado grava uma sessão skipped para a ocorrência', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'skipped', AGORA);
    const sessoes = await db.workoutSessions.where('occurrenceKey').equals(occ.occurrenceKey).toArray();
    expect(sessoes).toHaveLength(1);
    expect(sessoes[0]).toMatchObject({ planId: 'plano-abc', dayId: 'dia-a', status: 'skipped', endedAtUtc: AGORA });
  });

  it('pular também avança a fila para o próximo dia', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'skipped', AGORA);
    expect((await ocorrenciaObrigatoria()).dayId).toBe('dia-b');
  });

  it('duplo toque em concluir avança a fila só uma vez', async () => {
    const occ = await comPlanoSalvo();
    await repo.startSession(occ, AGORA);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    expect(await db.trainingQueue.get('plano-abc')).toMatchObject({ nextDayIndex: 1, advanceCount: 1 });
  });

  it('dois toques simultâneos em concluir avançam a fila só uma vez', async () => {
    const occ = await comPlanoSalvo();
    await repo.startSession(occ, AGORA);
    await Promise.all([
      repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS),
      repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS),
    ]);
    expect(await db.trainingQueue.get('plano-abc')).toMatchObject({ nextDayIndex: 1, advanceCount: 1 });
  });

  it('duplo toque em pular grava uma única sessão skipped', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'skipped', AGORA);
    await repo.closeOccurrence(occ.occurrenceKey, 'skipped', DEPOIS);
    expect(await db.workoutSessions.where('occurrenceKey').equals(occ.occurrenceKey).count()).toBe(1);
  });

  it('a chave antiga não fecha a sessão em andamento da ocorrência nova', async () => {
    const occA = await comPlanoSalvo();
    await repo.closeOccurrence(occA.occurrenceKey, 'skipped', AGORA);
    const occB = await ocorrenciaObrigatoria();
    const sessaoB = await repo.startSession(occB, DEPOIS);
    await repo.closeOccurrence(occA.occurrenceKey, 'completed', DEPOIS);
    expect((await db.workoutSessions.get(sessaoB.id))?.status).toBe('in_progress');
  });

  it('se gravar a fila falhar, a sessão não é fechada (mesma transação)', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    const falha = () => {
      throw new Error('falha injetada na fila');
    };
    db.trainingQueue.hook('creating', falha);
    db.trainingQueue.hook('updating', falha);
    await expect(repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS)).rejects.toThrow();
    db.trainingQueue.hook('creating').unsubscribe(falha);
    db.trainingQueue.hook('updating').unsubscribe(falha);
    expect((await db.workoutSessions.get(sessao.id))?.status).toBe('in_progress');
  });

  it('se gravar a sessão falhar, a fila não avança (mesma transação)', async () => {
    const occ = await comPlanoSalvo();
    await repo.startSession(occ, AGORA);
    const falha = () => {
      throw new Error('falha injetada na sessão');
    };
    db.workoutSessions.hook('creating', falha);
    db.workoutSessions.hook('updating', falha);
    await expect(repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS)).rejects.toThrow();
    db.workoutSessions.hook('creating').unsubscribe(falha);
    db.workoutSessions.hook('updating').unsubscribe(falha);
    expect(await db.trainingQueue.get('plano-abc')).toEqual(initialQueueState(planoABC()));
  });

  it('a chave de um plano antigo não avança a fila do plano ativo novo', async () => {
    const occAntigo = await comPlanoSalvo();
    await repo.savePlan(planoABC({ id: 'plano-novo', name: 'Novo' }));
    await repo.closeOccurrence(occAntigo.occurrenceKey, 'completed', AGORA);
    expect(await db.trainingQueue.get('plano-novo')).toEqual({ planId: 'plano-novo', nextDayIndex: 0, advanceCount: 0 });
  });

  it('estado de fila com planId de outro plano não é usado para avançar o plano ativo', async () => {
    await repo.savePlan(planoABC());
    await repo.savePlan(planoABC({ id: 'plano-novo', name: 'Novo' }));
    // Estado do plano antigo com o mesmo advanceCount do novo.
    await db.trainingQueue.put({ planId: 'plano-abc', nextDayIndex: 0, advanceCount: 0 });
    const occNovo = await ocorrenciaObrigatoria();
    expect(occNovo.planId).toBe('plano-novo');
    await repo.closeOccurrence(occNovo.occurrenceKey, 'completed', AGORA);
    expect(await db.trainingQueue.get('plano-abc')).toEqual({ planId: 'plano-abc', nextDayIndex: 0, advanceCount: 0 });
    expect(await db.trainingQueue.get('plano-novo')).toMatchObject({ nextDayIndex: 1, advanceCount: 1 });
  });
});

describe('TrainingRepository — séries e histórico', () => {
  it('addSet grava a série com um id gerado', async () => {
    const gravada = await repo.addSet(serie());
    expect(gravada.id).toEqual(expect.any(String));
    expect(await db.setLogs.get(gravada.id)).toEqual(gravada);
  });

  it('addSet rejeita série inválida para o tracking_mode e não a grava', async () => {
    await repo.addSet(serie());
    const invalida = serie({ trackingModeSnapshot: 'duration_seconds' });
    await expect(repo.addSet(invalida)).rejects.toThrow();
    expect(await db.setLogs.count()).toBe(1);
  });

  it('historyFor devolve só as séries do exercício pedido', async () => {
    await repo.addSet(serie({ exerciseId: 'supino' }));
    await repo.addSet(serie({ exerciseId: 'agachamento', exerciseNameSnapshot: 'Agachamento' }));
    const historico = await repo.historyFor('supino', 10);
    expect(historico.map((s) => s.exerciseId)).toEqual(['supino']);
  });

  it('historyFor devolve as mais recentes primeiro, limitadas a `limit`', async () => {
    await repo.addSet(serie({ loggedAtUtc: '2026-12-14T10:00:00.000Z', reps: 8 }));
    await repo.addSet(serie({ loggedAtUtc: '2026-12-16T10:00:00.000Z', reps: 10 }));
    await repo.addSet(serie({ loggedAtUtc: '2026-12-15T10:00:00.000Z', reps: 9 }));
    const historico = await repo.historyFor('supino', 2);
    expect(historico.map((s) => s.reps)).toEqual([10, 9]);
  });

  it('o histórico alimenta a sugestão dos últimos valores', async () => {
    await repo.addSet(serie({ loggedAtUtc: '2026-12-14T10:00:00.000Z', loadGrams: 40000, reps: 10 }));
    await repo.addSet(serie({ loggedAtUtc: '2026-12-16T10:00:00.000Z', loadGrams: 42500, reps: 8 }));
    const historico = await repo.historyFor('supino', 20);
    expect(suggestLastValues(historico, 'supino')).toEqual({ loadGrams: 42500, reps: 8 });
  });
});

describe('TrainingRepository — timer de descanso', () => {
  const timer = { startedAtUtc: AGORA, endsAtUtc: '2026-12-16T10:01:30.000Z' };

  it('sem timer iniciado, não há timer em andamento', async () => {
    expect(await repo.getRunningRestTimer()).toBeUndefined();
  });

  it('startRestTimer persiste início e fim absolutos, recuperados por getRunningRestTimer', async () => {
    await repo.startRestTimer('sessao-1', timer);
    expect(await repo.getRunningRestTimer()).toMatchObject(timer);
  });

  it('o timer é recuperado depois de reabrir o banco (app fechado e aberto de novo)', async () => {
    await repo.startRestTimer('sessao-1', timer);
    db.close();
    db = new RotinaDB(db.name);
    repo = new TrainingRepository(db);
    expect(await repo.getRunningRestTimer()).toMatchObject(timer);
  });

  it('iniciar um novo timer substitui o anterior (só um em andamento)', async () => {
    await repo.startRestTimer('sessao-1', timer);
    const novo = { startedAtUtc: DEPOIS, endsAtUtc: '2026-12-16T11:02:00.000Z' };
    await repo.startRestTimer('sessao-1', novo);
    expect(await repo.getRunningRestTimer()).toMatchObject(novo);
    expect(await db.restTimers.where('status').equals('running').count()).toBe(1);
  });
});
