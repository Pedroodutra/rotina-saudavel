import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoUtc } from '../../domain/types';
import { addRest, pauseRest, resumeRest, startRest, type RestClock } from '../../domain/training/rest';
import type { PlanExercise, SetLog, TrainingOccurrence, TrainingPlan, WorkoutSession } from '../../domain/training/types';
import { RotinaDB } from '../db';
import { TrainingRepository } from './training-repo';

/**
 * T-313 (H20, D3-8, D3-9): execução na academia, camada de dados.
 * Descanso:
 * - `startRestAfterSet(sessão, série, relógio, virarPadrão)` grava o relógio no
 *   `restTimers` que já existe (um só em andamento), com `startedAtUtc`/`endsAtUtc`
 *   coerentes (fim = início + planejado + acréscimos + pausas fechadas), porque
 *   `getRunningRestTimer` (antigo) lê esses dois campos; `virarPadrão` grava
 *   `WorkoutSession.sessionRestSeconds`.
 * - `updateRunningRest` grava pausar/retomar/"+30 s"/reiniciar; `getRunningRestClock` devolve o relógio.
 * - `finishRest` grava planejado/real/acréscimos NA SÉRIE que originou o descanso.
 * Extras do ciclo:
 * - `saveCarryovers` grava um `TrainingCarryover` pendente por escolha, só para um
 *   treino que ainda vem NESTE ciclo, depois da origem. Escolha inválida ⇒ rejeita e
 *   nada é gravado (tudo ou nada).
 * - Sugestão da Sentinela (onda 1): um treino que já tem o mesmo exercício não é
 *   destino (as séries contariam duas vezes): `saveCarryovers` rejeita, e
 *   `extrasFor` não mostra um extra cujo exercício já está no treino de destino.
 * - `extrasFor(ocorrência)` = pendentes do ciclo atual para aquele treino.
 * Contratos inferidos: `saveCarryovers` repetido (duplo toque) não duplica;
 * `finishRest` sem descanso em andamento não faz nada.
 */

const HOJE = '2026-12-17';
/** 17/12/2026 10:00 UTC. */
const T0 = Date.parse('2026-12-17T10:00:00.000Z');
function em(segundos: number): IsoUtc {
  return new Date(T0 + segundos * 1000).toISOString();
}

const TODOS_OS_DIAS = [0, 1, 2, 3, 4, 5, 6] as const;

function px(exerciseId: string, restSeconds = 90): PlanExercise {
  return { exerciseId, plannedSets: 3, repMin: 10, repMax: 10, restSeconds };
}

const A_EXERCICIOS = ['supino', 'crucifixo', 'triceps-polia', 'desenvolvimento', 'elevacao-lateral'].map((id) => px(id));

function planoABC(overrides: Partial<TrainingPlan> = {}): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    allowedWeekdays: [...TODOS_OS_DIAS],
    isActive: true,
    days: [
      { id: 'dia-a', label: 'A', exercises: A_EXERCICIOS },
      { id: 'dia-b', label: 'B', exercises: [px('remada'), px('rosca')] },
      { id: 'dia-c', label: 'C', exercises: [px('agachamento'), px('stiff')] },
    ],
    ...overrides,
  };
}

let db: RotinaDB;
let repo: TrainingRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-treino-execucao-${crypto.randomUUID()}`);
  repo = new TrainingRepository(db);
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

async function ocorrencia(): Promise<TrainingOccurrence> {
  const occ = await repo.nextOccurrence(HOJE);
  if (!occ) throw new Error('sem ocorrência de treino');
  return occ;
}

async function sessaoAtual(): Promise<{ occ: TrainingOccurrence; session: WorkoutSession }> {
  const occ = await ocorrencia();
  return { occ, session: await repo.startSession(occ, em(0)) };
}

async function serie(session: WorkoutSession, exerciseId: string, segundos: number, setIndex = 1): Promise<SetLog> {
  return repo.addSet({
    sessionId: session.id,
    exerciseId,
    exerciseNameSnapshot: exerciseId,
    trackingModeSnapshot: 'weight_reps',
    setIndex,
    loadGrams: 40_000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: em(segundos),
  });
}

/** Conclui (ou pula) a ocorrência atual sem registrar nada. */
async function fechar(outcome: 'completed' | 'skipped' = 'skipped'): Promise<void> {
  const occ = await ocorrencia();
  await repo.closeOccurrence(occ.occurrenceKey, outcome, em(3600));
}

async function sessaoDe(id: string): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.get(id);
}

async function serieGravada(id: string): Promise<SetLog | undefined> {
  return db.setLogs.get(id);
}

describe('descanso persistido (startRestAfterSet / getRunningRestTimer)', () => {
  beforeEach(async () => {
    await repo.savePlan(planoABC());
  });

  it('registrar a série inicia o descanso do plano: o timer antigo vê início e fim', async () => {
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 30);
    await repo.startRestAfterSet(session.id, s.id, startRest(em(30), 90), true);
    expect(await repo.getRunningRestTimer()).toEqual({ startedAtUtc: em(30), endsAtUtc: em(120) });
  });

  it('o relógio gravado volta igual (planejado, acréscimos e pausas)', async () => {
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 30);
    const clock = startRest(em(30), 90);
    await repo.startRestAfterSet(session.id, s.id, clock, true);
    expect(await repo.getRunningRestClock(session.id)).toEqual(clock);
  });

  it('1ª série: o valor escolhido vira o padrão da sessão (sessionRestSeconds)', async () => {
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 30);
    await repo.startRestAfterSet(session.id, s.id, startRest(em(30), 120), true);
    expect((await sessaoDe(session.id))?.sessionRestSeconds).toBe(120);
  });

  it('sem virar padrão, a sessão não ganha sessionRestSeconds', async () => {
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 30);
    await repo.startRestAfterSet(session.id, s.id, startRest(em(30), 90), false);
    expect((await sessaoDe(session.id))?.sessionRestSeconds).toBeUndefined();
  });

  it('um descanso novo encerra o anterior: só um fica em andamento', async () => {
    const { session } = await sessaoAtual();
    const s1 = await serie(session, 'supino', 30);
    await repo.startRestAfterSet(session.id, s1.id, startRest(em(30), 90), true);
    const s2 = await serie(session, 'supino', 150, 2);
    await repo.startRestAfterSet(session.id, s2.id, startRest(em(150), 90), false);
    expect(await db.restTimers.where('status').equals('running').count()).toBe(1);
    expect(await repo.getRunningRestTimer()).toEqual({ startedAtUtc: em(150), endsAtUtc: em(240) });
  });

  it('o relógio de outra sessão não aparece', async () => {
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 30);
    await repo.startRestAfterSet(session.id, s.id, startRest(em(30), 90), true);
    expect(await repo.getRunningRestClock('outra-sessao')).toBeUndefined();
  });

  it('sem descanso em andamento, não há relógio', async () => {
    const { session } = await sessaoAtual();
    expect(await repo.getRunningRestClock(session.id)).toBeUndefined();
  });
});

describe('pausar, retomar e "+30 s" (updateRunningRest)', () => {
  let session: WorkoutSession;
  let clock: RestClock;

  beforeEach(async () => {
    await repo.savePlan(planoABC());
    ({ session } = await sessaoAtual());
    const s = await serie(session, 'supino', 0);
    clock = startRest(em(0), 90);
    await repo.startRestAfterSet(session.id, s.id, clock, true);
  });

  it('"+30 s": 1:30 vira 2:00 e o fim do timer antigo anda 30 s', async () => {
    await repo.updateRunningRest(session.id, addRest(clock));
    expect(await repo.getRunningRestTimer()).toEqual({ startedAtUtc: em(0), endsAtUtc: em(120) });
  });

  it('"+30 s" fica gravado no relógio', async () => {
    await repo.updateRunningRest(session.id, addRest(clock));
    expect((await repo.getRunningRestClock(session.id))?.addedSeconds).toBe(30);
  });

  it('pausa em andamento fica gravada (sobrevive a recarregar)', async () => {
    const pausado = pauseRest(clock, em(10));
    await repo.updateRunningRest(session.id, pausado);
    expect(await repo.getRunningRestClock(session.id)).toEqual(pausado);
  });

  it('pausa de 30 s já retomada empurra o fim em 30 s', async () => {
    const retomado = resumeRest(pauseRest(clock, em(10)), em(40));
    await repo.updateRunningRest(session.id, retomado);
    expect(await repo.getRunningRestTimer()).toEqual({ startedAtUtc: em(0), endsAtUtc: em(120) });
  });

  it('reiniciar com outro valor move o início e o fim', async () => {
    await repo.updateRunningRest(session.id, startRest(em(20), 60));
    expect(await repo.getRunningRestTimer()).toEqual({ startedAtUtc: em(20), endsAtUtc: em(80) });
  });
});

describe('finishRest: planejado, real e acréscimos na série', () => {
  let session: WorkoutSession;
  let s: SetLog;
  let clock: RestClock;

  beforeEach(async () => {
    await repo.savePlan(planoABC());
    ({ session } = await sessaoAtual());
    s = await serie(session, 'supino', 0);
    clock = startRest(em(0), 90);
    await repo.startRestAfterSet(session.id, s.id, clock, true);
  });

  it('aceite H20: padrão 1:30, "+30 s" e descanso até o fim ⇒ a série guarda 120 s', async () => {
    await repo.updateRunningRest(session.id, addRest(clock));
    await repo.finishRest(session.id, em(120));
    const gravada = await serieGravada(s.id);
    expect(gravada?.restActualSeconds).toBe(120);
    expect(gravada?.restPlannedSeconds).toBe(90);
    expect(gravada?.restAddedSeconds).toBe(30);
  });

  it('sem acréscimo, grava 0 em acréscimos', async () => {
    await repo.finishRest(session.id, em(90));
    expect((await serieGravada(s.id))?.restAddedSeconds).toBe(0);
  });

  it('o real é o tempo de fato descansado (pode ser menor que o planejado)', async () => {
    await repo.finishRest(session.id, em(45));
    expect((await serieGravada(s.id))?.restActualSeconds).toBe(45);
  });

  it('o real desconta as pausas', async () => {
    await repo.updateRunningRest(session.id, resumeRest(pauseRest(clock, em(10)), em(40)));
    await repo.finishRest(session.id, em(100));
    expect((await serieGravada(s.id))?.restActualSeconds).toBe(70);
  });

  it('o real desconta uma pausa ainda aberta no momento de encerrar', async () => {
    await repo.updateRunningRest(session.id, pauseRest(clock, em(30)));
    await repo.finishRest(session.id, em(100));
    expect((await serieGravada(s.id))?.restActualSeconds).toBe(30);
  });

  it('depois de encerrar, não há mais descanso em andamento', async () => {
    await repo.finishRest(session.id, em(90));
    expect(await repo.getRunningRestTimer()).toBeUndefined();
    expect(await repo.getRunningRestClock(session.id)).toBeUndefined();
  });

  it('encerrar de novo não muda o que foi gravado na série', async () => {
    await repo.finishRest(session.id, em(90));
    await repo.finishRest(session.id, em(300));
    expect((await serieGravada(s.id))?.restActualSeconds).toBe(90);
  });

  it('grava só na série que originou o descanso', async () => {
    const outra = await serie(session, 'crucifixo', 200);
    await repo.finishRest(session.id, em(90));
    const intocada = await serieGravada(outra.id);
    expect(intocada?.restActualSeconds).toBeUndefined();
    expect(intocada?.restPlannedSeconds).toBeUndefined();
  });

  it('o resto da série não muda (carga, reps, horário)', async () => {
    await repo.finishRest(session.id, em(90));
    const gravada = await serieGravada(s.id);
    expect(gravada).toMatchObject({ loadGrams: 40_000, reps: 10, loggedAtUtc: em(0), isWarmup: false });
  });
});

describe('finishRest sem descanso em andamento', () => {
  it('não faz nada e não lança', async () => {
    await repo.savePlan(planoABC());
    const { session } = await sessaoAtual();
    const s = await serie(session, 'supino', 0);
    await expect(repo.finishRest(session.id, em(90))).resolves.toBeUndefined();
    expect((await serieGravada(s.id))?.restActualSeconds).toBeUndefined();
  });
});

describe('extras do ciclo (saveCarryovers / extrasFor)', () => {
  beforeEach(async () => {
    await repo.savePlan(planoABC());
  });

  /** Treino A: faz os 3 primeiros, conclui e devolve a sessão. */
  async function fazerAComTres(): Promise<WorkoutSession> {
    const { occ, session } = await sessaoAtual();
    expect(occ.dayLabel).toBe('A');
    await serie(session, 'supino', 30);
    await serie(session, 'crucifixo', 200);
    await serie(session, 'triceps-polia', 400);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', em(600));
    return session;
  }

  const FALTANTES = [px('desenvolvimento'), px('elevacao-lateral')];

  it('grava um extra pendente por escolha, com a prescrição de origem', async () => {
    const session = await fazerAComTres();
    const salvos = await repo.saveCarryovers(
      session.id,
      FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' })),
      em(610),
    );
    expect(salvos).toHaveLength(2);
    expect(salvos.map((c) => c.exerciseId).sort()).toEqual(['desenvolvimento', 'elevacao-lateral']);
    for (const c of salvos) {
      expect(c).toMatchObject({
        planId: 'plano-abc',
        cycleStartAdvance: 0,
        fromSessionId: session.id,
        fromDayId: 'dia-a',
        toDayId: 'dia-c',
        status: 'pending',
        createdAtUtc: em(610),
      });
      expect(c.planned).toEqual(px(c.exerciseId));
    }
    expect(await db.trainingCarryovers.count()).toBe(2);
  });

  it('aceite H20: A com 5, faz 3 e passa 2 para o C ⇒ o B aparece normal, sem extras', async () => {
    const session = await fazerAComTres();
    await repo.saveCarryovers(session.id, FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' })), em(610));
    const occB = await ocorrencia();
    expect(occB.dayLabel).toBe('B');
    expect(await repo.extrasFor(occB)).toEqual([]);
  });

  it('aceite H20: o C aparece com os 2 extras', async () => {
    const session = await fazerAComTres();
    await repo.saveCarryovers(session.id, FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' })), em(610));
    await fechar(); // B
    const occC = await ocorrencia();
    expect(occC.dayLabel).toBe('C');
    expect((await repo.extrasFor(occC)).map((c) => c.exerciseId).sort()).toEqual(['desenvolvimento', 'elevacao-lateral']);
  });

  it('aceite H20: no próximo A os extras não aparecem, e o registro continua guardado', async () => {
    const session = await fazerAComTres();
    await repo.saveCarryovers(session.id, FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' })), em(610));
    await fechar(); // B
    await fechar(); // C (os extras não foram feitos)
    const occA2 = await ocorrencia();
    expect(occA2.dayLabel).toBe('A');
    expect(await repo.extrasFor(occA2)).toEqual([]);
    expect(await db.trainingCarryovers.count()).toBe(2);
  });

  it('os extras não passam para o C do ciclo seguinte', async () => {
    const session = await fazerAComTres();
    await repo.saveCarryovers(session.id, FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' })), em(610));
    await fechar(); // B
    await fechar(); // C
    await fechar(); // A do ciclo 2
    await fechar(); // B do ciclo 2
    const occC2 = await ocorrencia();
    expect(occC2.dayLabel).toBe('C');
    expect(await repo.extrasFor(occC2)).toEqual([]);
  });

  it('no 2º ciclo, o extra fica ligado ao ciclo novo (cycleStartAdvance = 3) e aparece no B', async () => {
    await fechar(); // A
    await fechar(); // B
    await fechar(); // C
    const { occ, session } = await sessaoAtual(); // A do ciclo 2
    expect(occ.dayLabel).toBe('A');
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', em(600));
    const [salvo] = await repo.saveCarryovers(session.id, [{ exercise: px('supino'), toDayId: 'dia-b' }], em(610));
    expect(salvo?.cycleStartAdvance).toBe(3);
    const occB2 = await ocorrencia();
    expect((await repo.extrasFor(occB2)).map((c) => c.exerciseId)).toEqual(['supino']);
  });

  it('sem escolhas ("não passar" em todos), não grava nada', async () => {
    const session = await fazerAComTres();
    expect(await repo.saveCarryovers(session.id, [], em(610))).toEqual([]);
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('duplo toque: salvar as mesmas escolhas de novo não duplica', async () => {
    const session = await fazerAComTres();
    const escolhas = FALTANTES.map((exercise) => ({ exercise, toDayId: 'dia-c' }));
    await repo.saveCarryovers(session.id, escolhas, em(610));
    await repo.saveCarryovers(session.id, escolhas, em(611));
    expect(await db.trainingCarryovers.count()).toBe(2);
  });

  it('nunca volta para o próprio treino: A ⇒ A é rejeitado', async () => {
    const session = await fazerAComTres();
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('desenvolvimento'), toDayId: 'dia-a' }], em(610)));
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('não vai para um treino que já passou neste ciclo: B ⇒ A é rejeitado', async () => {
    await fechar(); // A
    const { occ, session } = await sessaoAtual(); // B
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', em(600));
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('remada'), toDayId: 'dia-a' }], em(610)));
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('o último treino do ciclo não tem destino: C ⇒ qualquer um é rejeitado', async () => {
    await fechar(); // A
    await fechar(); // B
    const { occ, session } = await sessaoAtual(); // C
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', em(600));
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('stiff'), toDayId: 'dia-a' }], em(610)));
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('stiff'), toDayId: 'dia-b' }], em(610)));
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('treino de destino que não existe no plano é rejeitado', async () => {
    const session = await fazerAComTres();
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('desenvolvimento'), toDayId: 'dia-z' }], em(610)));
  });

  it('sessão de origem que não existe é rejeitada', async () => {
    await rejeitaPelaRegra(repo.saveCarryovers('sessao-inexistente', [{ exercise: px('desenvolvimento'), toDayId: 'dia-c' }], em(610)));
  });

  it('tudo ou nada: uma escolha inválida no meio ⇒ nenhuma é gravada', async () => {
    const session = await fazerAComTres();
    await rejeitaPelaRegra(repo.saveCarryovers(
        session.id,
        [
          { exercise: px('desenvolvimento'), toDayId: 'dia-c' },
          { exercise: px('elevacao-lateral'), toDayId: 'dia-a' },
        ],
        em(610),
      ));
    expect(await db.trainingCarryovers.count()).toBe(0);
  });
});

describe('Sentinela: treino que já tem o mesmo exercício não é destino de extra', () => {
  /** C já tem "desenvolvimento" no plano. */
  function planoComRepetido(): TrainingPlan {
    const base = planoABC();
    return {
      ...base,
      days: base.days.map((d) => (d.id === 'dia-c' ? { ...d, exercises: [...d.exercises, px('desenvolvimento')] } : d)),
    };
  }

  async function concluirA(): Promise<WorkoutSession> {
    const { occ, session } = await sessaoAtual();
    await serie(session, 'supino', 30);
    await repo.closeOccurrence(occ.occurrenceKey, 'completed', em(600));
    return session;
  }

  it('passar "desenvolvimento" para o C, que já o tem, é rejeitado e nada é gravado', async () => {
    await repo.savePlan(planoComRepetido());
    const session = await concluirA();
    await rejeitaPelaRegra(repo.saveCarryovers(session.id, [{ exercise: px('desenvolvimento'), toDayId: 'dia-c' }], em(610)));
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('o mesmo exercício pode ir para o B, que não o tem', async () => {
    await repo.savePlan(planoComRepetido());
    const session = await concluirA();
    const salvos = await repo.saveCarryovers(session.id, [{ exercise: px('desenvolvimento'), toDayId: 'dia-b' }], em(610));
    expect(salvos.map((c) => c.toDayId)).toEqual(['dia-b']);
  });

  it('extra gravado antes de o plano ganhar o exercício não aparece no destino (não conta duas vezes)', async () => {
    await repo.savePlan(planoABC());
    const session = await concluirA();
    await repo.saveCarryovers(session.id, [{ exercise: px('desenvolvimento'), toDayId: 'dia-c' }], em(610));
    // A pessoa edita o plano e põe "desenvolvimento" no C.
    await repo.savePlan(planoComRepetido());
    await fechar(); // B
    const occC = await ocorrencia();
    expect(occC.dayLabel).toBe('C');
    expect(await repo.extrasFor(occC)).toEqual([]);
  });
});
