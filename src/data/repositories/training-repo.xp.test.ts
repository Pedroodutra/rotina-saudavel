import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoUtc, Weekday } from '../../domain/types';
import { initialQueueState } from '../../domain/training/queue';
import type { TrainingOccurrence, TrainingPlan } from '../../domain/training/types';
import { XP_RULES_VERSION, trainingRewardKey } from '../../domain/xp';
import { RotinaDB } from '../db';
import { TrainingRepository } from './training-repo';

/**
 * T-105 (H13): XP do treino concluído na mesma transação de `closeOccurrence`
 * e estorno ao excluir a sessão premiada.
 */

const HOJE = '2026-12-16';
const AGORA = '2026-12-16T10:00:00.000Z';
const DEPOIS = '2026-12-16T11:00:00.000Z';
const MAIS_TARDE = '2026-12-16T12:00:00.000Z';
const SEG_QUA_SEX: Weekday[] = [1, 3, 5];

/** Contrato novo do T-105: exclui a sessão e estorna o XP dela, se houver. */
interface ComDeleteSession {
  deleteSession(sessionId: string, nowUtc: IsoUtc): Promise<void>;
}

let contadorBanco = 0;
let db: RotinaDB;
let repo: TrainingRepository;

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  db = new RotinaDB(`teste-treino-xp-${contadorBanco}`);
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
      { id: 'dia-a', label: 'A', exercises: [] },
      { id: 'dia-b', label: 'B', exercises: [] },
      { id: 'dia-c', label: 'C', exercises: [] },
    ],
    allowedWeekdays: SEG_QUA_SEX,
    isActive: true,
    ...overrides,
  };
}

async function comPlanoSalvo(): Promise<TrainingOccurrence> {
  await repo.savePlan(planoABC());
  const occ = await repo.nextOccurrence(HOJE);
  if (!occ) throw new Error('esperava uma ocorrência de treino');
  return occ;
}

function deleteSession(sessionId: string, nowUtc: IsoUtc): Promise<void> {
  return (repo as unknown as ComDeleteSession).deleteSession(sessionId, nowUtc);
}

async function sessaoFechada(occurrenceKey: string) {
  const sessao = await db.workoutSessions.where('occurrenceKey').equals(occurrenceKey).first();
  if (!sessao) throw new Error('esperava a sessão fechada');
  return sessao;
}

describe('TrainingRepository — XP do treino concluído', () => {
  it('concluir a ocorrência lança um award de 40 XP com rewardKey training:occ:<occurrenceKey>', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const ledger = await db.xpLedger.toArray();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      entryType: 'award',
      rewardKey: trainingRewardKey(occ.occurrenceKey),
      awardKey: trainingRewardKey(occ.occurrenceKey),
      xpAmount: 40,
      module: 'training',
      ruleId: XP_RULES_VERSION,
    });
  });

  it('o award aponta para a sessão concluída (sourceRef) e para o plano (activityRefId)', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    expect((await db.xpLedger.toArray())[0]).toMatchObject({ sourceRef: sessao.id, activityRefId: 'plano-abc' });
  });

  it('concluir sem ter iniciado a sessão também lança o award apontando para a sessão criada', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    expect((await db.xpLedger.toArray())[0]?.sourceRef).toBe(sessao.id);
  });

  it('o award tem a data local no formato AAAA-MM-DD', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    expect((await db.xpLedger.toArray())[0]?.localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('duplo toque em concluir não duplica o XP', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    expect(await db.xpLedger.count()).toBe(1);
  });

  it('dois toques simultâneos em concluir gravam um só award', async () => {
    const occ = await comPlanoSalvo();
    await Promise.allSettled([
      repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS),
      repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS),
    ]);
    expect(await db.xpLedger.count()).toBe(1);
  });

  it('concluir duas ocorrências seguidas dá dois awards (80 XP)', async () => {
    const occA = await comPlanoSalvo();
    await repo.closeOccurrence(occA.occurrenceKey, 'completed', DEPOIS);
    const occB = await repo.nextOccurrence(HOJE);
    if (!occB) throw new Error('esperava a ocorrência B');
    await repo.closeOccurrence(occB.occurrenceKey, 'completed', MAIS_TARDE);
    const total = (await db.xpLedger.toArray()).reduce((s, e) => s + e.xpAmount, 0);
    expect(total).toBe(80);
  });

  it('pular a ocorrência não lança XP (só a concluída premia)', async () => {
    const occA = await comPlanoSalvo();
    await repo.closeOccurrence(occA.occurrenceKey, 'skipped', DEPOIS);
    const occB = await repo.nextOccurrence(HOJE);
    if (!occB) throw new Error('esperava a ocorrência B');
    await repo.closeOccurrence(occB.occurrenceKey, 'completed', MAIS_TARDE);
    const ledger = await db.xpLedger.toArray();
    expect(ledger.map((e) => e.rewardKey)).toEqual([trainingRewardKey(occB.occurrenceKey)]);
  });

  it('descartar a sessão não lança XP (o award vai para a sessão concluída depois)', async () => {
    const occ = await comPlanoSalvo();
    const descartada = await repo.startSession(occ, AGORA);
    await repo.discardSession(descartada.id, DEPOIS);
    const concluida = await repo.startSession(occ, DEPOIS);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', MAIS_TARDE);
    const ledger = await db.xpLedger.toArray();
    expect(ledger.map((e) => e.sourceRef)).toEqual([concluida.id]);
  });
});

describe('TrainingRepository — XP na mesma transação de closeOccurrence', () => {
  function injetarFalhaNoLedger(): () => void {
    const falha = () => {
      throw new Error('falha injetada no ledger');
    };
    db.xpLedger.hook('creating', falha);
    return () => db.xpLedger.hook('creating').unsubscribe(falha);
  }

  it('se gravar o XP falhar, closeOccurrence rejeita', async () => {
    const occ = await comPlanoSalvo();
    const remover = injetarFalhaNoLedger();
    await expect(repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS)).rejects.toThrow();
    remover();
  });

  it('se gravar o XP falhar, a sessão continua em andamento', async () => {
    const occ = await comPlanoSalvo();
    const sessao = await repo.startSession(occ, AGORA);
    const remover = injetarFalhaNoLedger();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS).catch(() => undefined);
    remover();
    expect((await db.workoutSessions.get(sessao.id))?.status).toBe('in_progress');
  });

  it('se gravar o XP falhar, a fila não avança', async () => {
    const occ = await comPlanoSalvo();
    const remover = injetarFalhaNoLedger();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS).catch(() => undefined);
    remover();
    expect(await db.trainingQueue.get('plano-abc')).toEqual(initialQueueState(planoABC()));
  });

  it('se gravar a fila falhar, nenhum XP novo é lançado', async () => {
    const occA = await comPlanoSalvo();
    await repo.closeOccurrence(occA.occurrenceKey, 'completed', DEPOIS);
    const occB = await repo.nextOccurrence(HOJE);
    if (!occB) throw new Error('esperava a ocorrência B');
    const falha = () => {
      throw new Error('falha injetada na fila');
    };
    db.trainingQueue.hook('creating', falha);
    db.trainingQueue.hook('updating', falha);
    await repo.closeOccurrence(occB.occurrenceKey, 'completed', MAIS_TARDE).catch(() => undefined);
    db.trainingQueue.hook('creating').unsubscribe(falha);
    db.trainingQueue.hook('updating').unsubscribe(falha);
    expect((await db.xpLedger.toArray()).map((e) => e.rewardKey)).toEqual([trainingRewardKey(occA.occurrenceKey)]);
  });

  it('depois de uma falha no XP, concluir de novo funciona e lança um só award', async () => {
    const occ = await comPlanoSalvo();
    const remover = injetarFalhaNoLedger();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS).catch(() => undefined);
    remover();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', MAIS_TARDE);
    expect(await db.xpLedger.count()).toBe(1);
  });
});

describe('TrainingRepository — deleteSession estorna o XP', () => {
  it('excluir a sessão premiada remove a sessão', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    await deleteSession(sessao.id, MAIS_TARDE);
    expect(await db.workoutSessions.get(sessao.id)).toBeUndefined();
  });

  it('excluir a sessão premiada lança um estorno de −40 XP apontando para o award', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    const award = await db.xpLedger.where('awardKey').equals(trainingRewardKey(occ.occurrenceKey)).first();
    await deleteSession(sessao.id, MAIS_TARDE);
    const estornos = await db.xpLedger.filter((e) => e.entryType === 'reversal').toArray();
    expect(estornos).toHaveLength(1);
    expect(estornos[0]).toMatchObject({ reversesId: award?.id, xpAmount: -40, createdAtUtc: MAIS_TARDE });
  });

  it('excluir a sessão premiada mantém o award no ledger e zera o líquido', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    await deleteSession(sessao.id, MAIS_TARDE);
    const ledger = await db.xpLedger.toArray();
    expect(ledger.map((e) => e.entryType).sort()).toEqual(['award', 'reversal']);
    expect(ledger.reduce((s, e) => s + e.xpAmount, 0)).toBe(0);
  });

  it('excluir uma sessão pulada não lança estorno', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'skipped', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    await deleteSession(sessao.id, MAIS_TARDE);
    expect(await db.workoutSessions.get(sessao.id)).toBeUndefined();
    expect(await db.xpLedger.count()).toBe(0);
  });

  it('excluir a mesma sessão duas vezes não lança um segundo estorno', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    await deleteSession(sessao.id, MAIS_TARDE);
    await deleteSession(sessao.id, MAIS_TARDE);
    expect(await db.xpLedger.filter((e) => e.entryType === 'reversal').count()).toBe(1);
  });

  it('se gravar o estorno falhar, a sessão não é excluída (mesma transação)', async () => {
    const occ = await comPlanoSalvo();
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', DEPOIS);
    const sessao = await sessaoFechada(occ.occurrenceKey);
    const falha = () => {
      throw new Error('falha injetada no estorno');
    };
    db.xpLedger.hook('creating', falha);
    await expect(deleteSession(sessao.id, MAIS_TARDE)).rejects.toThrow('falha injetada no estorno');
    db.xpLedger.hook('creating').unsubscribe(falha);
    expect(await db.workoutSessions.get(sessao.id)).toBeDefined();
  });
});
