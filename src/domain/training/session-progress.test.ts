import { describe, expect, it } from 'vitest';
import {
  carryoverTargets,
  cycleStartOf,
  exerciseProgress,
  extrasForDay,
  missingExercises,
} from './session-progress';
import type { PlanExercise, SetLog, TrainingCarryover, TrainingPlan, TrainingQueueState } from './types';

/**
 * T-312 (H20, D3-9): progresso por exercício em qualquer ordem (aquecimento não
 * conta), faltantes, ciclo da fila e extras que só valem no mesmo ciclo.
 */

const AGORA = '2026-12-17T18:00:00.000Z';

function ex(exerciseId: string, plannedSets = 3): PlanExercise {
  return { exerciseId, plannedSets, repMin: 10, repMax: 10, restSeconds: 90 };
}

let contadorSerie = 0;
function serie(exerciseId: string, overrides: Partial<SetLog> = {}): SetLog {
  contadorSerie += 1;
  return {
    id: `set-${contadorSerie}`,
    sessionId: 'sessao-a',
    exerciseId,
    exerciseNameSnapshot: exerciseId,
    trackingModeSnapshot: 'weight_reps',
    setIndex: contadorSerie,
    loadGrams: 40_000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: AGORA,
    ...overrides,
  };
}

function plano(labels: string[]): TrainingPlan {
  return {
    id: 'plano',
    name: labels.join(''),
    revision: 1,
    days: labels.map((l) => ({ id: `dia-${l.toLowerCase()}`, label: l, exercises: [] })),
    allowedWeekdays: [1, 2, 3, 4, 5],
    isActive: true,
  };
}

function fila(nextDayIndex: number, advanceCount: number): TrainingQueueState {
  return { planId: 'plano', nextDayIndex, advanceCount };
}

let contadorExtra = 0;
function extra(exerciseId: string, toDayId: string, cycleStartAdvance: number, overrides: Partial<TrainingCarryover> = {}): TrainingCarryover {
  contadorExtra += 1;
  return {
    id: `tc-${contadorExtra}`,
    planId: 'plano',
    cycleStartAdvance,
    fromSessionId: 'sessao-a',
    fromDayId: 'dia-a',
    toDayId,
    exerciseId,
    planned: ex(exerciseId, 4),
    status: 'pending',
    createdAtUtc: AGORA,
    ...overrides,
  };
}

const ABC = plano(['A', 'B', 'C']);

// ---------------------------------------------------------------------------
// exerciseProgress / missingExercises
// ---------------------------------------------------------------------------

describe('exerciseProgress', () => {
  it('um item por exercício do treino, na ordem planejada, com as séries planejadas', () => {
    const r = exerciseProgress([ex('supino', 3), ex('crucifixo', 4)], [], []);
    expect(r.map((p) => [p.exerciseId, p.plannedSets])).toEqual([
      ['supino', 3],
      ['crucifixo', 4],
    ]);
  });

  it('sem séries: nada começado e doneSets = 0', () => {
    const [p] = exerciseProgress([ex('supino')], [], []);
    expect(p).toMatchObject({ doneSets: 0, started: false, extra: false });
  });

  it('conta as séries de trabalho de cada exercício', () => {
    const r = exerciseProgress([ex('supino'), ex('crucifixo')], [], [serie('supino'), serie('supino'), serie('crucifixo')]);
    expect(r.map((p) => p.doneSets)).toEqual([2, 1]);
  });

  it('aquecimento não conta como série feita', () => {
    const [p] = exerciseProgress([ex('supino')], [], [serie('supino', { isWarmup: true })]);
    expect(p).toMatchObject({ doneSets: 0, started: false });
  });

  it('qualquer ordem: começar pelo último exercício marca só ele como começado', () => {
    const r = exerciseProgress([ex('supino'), ex('crucifixo'), ex('triceps')], [], [serie('triceps')]);
    expect(r.map((p) => p.started)).toEqual([false, false, true]);
  });

  it('séries de exercício fora do treino não entram na lista', () => {
    const r = exerciseProgress([ex('supino')], [], [serie('outro')]);
    expect(r.map((p) => p.exerciseId)).toEqual(['supino']);
    expect(r[0]?.doneSets).toBe(0);
  });

  it('extras do ciclo entram depois dos planejados, marcados como extra e com a prescrição de origem', () => {
    const r = exerciseProgress([ex('remada')], [extra('supino', 'dia-c', 0)], []);
    expect(r.map((p) => [p.exerciseId, p.extra, p.plannedSets])).toEqual([
      ['remada', false, 3],
      ['supino', true, 4],
    ]);
  });

  it('séries feitas num extra contam para ele', () => {
    const r = exerciseProgress([ex('remada')], [extra('supino', 'dia-c', 0)], [serie('supino')]);
    expect(r[1]).toMatchObject({ exerciseId: 'supino', extra: true, doneSets: 1, started: true });
  });
});

describe('missingExercises', () => {
  it('devolve os exercícios sem nenhuma série de trabalho, na ordem', () => {
    const progresso = exerciseProgress(
      [ex('e1'), ex('e2'), ex('e3'), ex('e4'), ex('e5')],
      [],
      [serie('e1'), serie('e3'), serie('e5'), serie('e2', { isWarmup: true })],
    );
    expect(missingExercises(progresso)).toEqual(['e2', 'e4']);
  });

  it('um exercício com só parte das séries não falta (já foi começado)', () => {
    const progresso = exerciseProgress([ex('e1', 4)], [], [serie('e1')]);
    expect(missingExercises(progresso)).toEqual([]);
  });

  it('extras não feitos também faltam', () => {
    const progresso = exerciseProgress([ex('remada')], [extra('supino', 'dia-c', 0)], [serie('remada')]);
    expect(missingExercises(progresso)).toEqual(['supino']);
  });

  it('tudo feito ⇒ lista vazia', () => {
    const progresso = exerciseProgress([ex('e1'), ex('e2')], [], [serie('e2'), serie('e1')]);
    expect(missingExercises(progresso)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Ciclo
// ---------------------------------------------------------------------------

describe('cycleStartOf', () => {
  it('fila nova (A, avanço 0) ⇒ ciclo começa em 0', () => {
    expect(cycleStartOf(fila(0, 0), ABC, 0)).toBe(0);
  });

  it('B e C do primeiro ciclo (avanços 1 e 2) pertencem ao ciclo 0', () => {
    expect(cycleStartOf(fila(1, 1), ABC, 1)).toBe(0);
    expect(cycleStartOf(fila(2, 2), ABC, 2)).toBe(0);
  });

  it('o A seguinte (avanço 3) começa um ciclo novo', () => {
    expect(cycleStartOf(fila(0, 3), ABC, 3)).toBe(3);
  });

  it('a ocorrência que acabou de fechar: com a fila em B (avanço 4), o A do avanço 3 é do ciclo 3', () => {
    expect(cycleStartOf(fila(1, 4), ABC, 3)).toBe(3);
  });

  it('a ocorrência que acabou de fechar: com a fila de volta no A (avanço 6), o C do avanço 5 é do ciclo 3', () => {
    expect(cycleStartOf(fila(0, 6), ABC, 5)).toBe(3);
  });

  it('com a fila em C no avanço 7, o ciclo começou no avanço 5', () => {
    expect(cycleStartOf(fila(2, 7), ABC, 7)).toBe(5);
    expect(cycleStartOf(fila(2, 7), ABC, 6)).toBe(5);
  });

  it('plano AB: avanços 2 e 3 são o segundo ciclo (começa em 2)', () => {
    const AB = plano(['A', 'B']);
    expect(cycleStartOf(fila(0, 2), AB, 2)).toBe(2);
    expect(cycleStartOf(fila(1, 3), AB, 3)).toBe(2);
  });
});

describe('carryoverTargets', () => {
  it('ABC, faltou no A ⇒ pode ir para B ou C', () => {
    expect(carryoverTargets(ABC, 0).map((d) => d.label)).toEqual(['B', 'C']);
  });

  it('ABC, faltou no B ⇒ só C (nunca volta para o A)', () => {
    expect(carryoverTargets(ABC, 1).map((d) => d.label)).toEqual(['C']);
  });

  it('o último treino do ciclo não tem destino (não passa para o próximo ciclo)', () => {
    expect(carryoverTargets(ABC, 2)).toEqual([]);
  });

  it('nunca inclui o próprio treino', () => {
    const ABCDE = plano(['A', 'B', 'C', 'D', 'E']);
    for (let i = 0; i < 5; i++) {
      const dia = ABCDE.days[i];
      expect(carryoverTargets(ABCDE, i).map((d) => d.id), `dia ${i}`).not.toContain(dia?.id);
    }
  });

  it('ABCDE, faltou no C ⇒ D ou E', () => {
    expect(carryoverTargets(plano(['A', 'B', 'C', 'D', 'E']), 2).map((d) => d.label)).toEqual(['D', 'E']);
  });

  it('plano de um treino só (A) ⇒ sem destino', () => {
    expect(carryoverTargets(plano(['A']), 0)).toEqual([]);
  });
});

describe('extrasForDay', () => {
  it('devolve os pendentes do treino no ciclo atual', () => {
    const lista = [extra('supino', 'dia-c', 0), extra('crucifixo', 'dia-c', 0)];
    expect(extrasForDay(lista, 'dia-c', 0).map((c) => c.exerciseId)).toEqual(['supino', 'crucifixo']);
  });

  it('não mostra extras de outro treino', () => {
    expect(extrasForDay([extra('supino', 'dia-c', 0)], 'dia-b', 0)).toEqual([]);
  });

  it('extras de outro ciclo não aparecem', () => {
    expect(extrasForDay([extra('supino', 'dia-c', 0)], 'dia-c', 3)).toEqual([]);
  });

  it('extras já feitos não aparecem como pendentes', () => {
    expect(extrasForDay([extra('supino', 'dia-c', 0, { status: 'done', doneAtUtc: AGORA })], 'dia-c', 0)).toEqual([]);
  });
});

describe('aceite H20 no domínio: A com 5, faz 3, passa 2 para o C', () => {
  const plan: TrainingPlan = {
    ...ABC,
    days: [
      { id: 'dia-a', label: 'A', exercises: [ex('e1'), ex('e2'), ex('e3'), ex('e4'), ex('e5')] },
      { id: 'dia-b', label: 'B', exercises: [ex('b1')] },
      { id: 'dia-c', label: 'C', exercises: [ex('c1')] },
    ],
  };
  /** Conclui o A (avanço 0) com e1–e3 feitos e passa os faltantes para o C. */
  function cenario(): { faltantes: string[]; passados: TrainingCarryover[] } {
    const faltantes = missingExercises(
      exerciseProgress(plan.days[0]?.exercises ?? [], [], [serie('e1'), serie('e2'), serie('e3')]),
    );
    const ciclo = cycleStartOf(fila(0, 0), plan, 0);
    return { faltantes, passados: faltantes.map((id) => extra(id, 'dia-c', ciclo)) };
  }

  it('faltam os 2 exercícios não feitos e o C é um destino válido', () => {
    const { faltantes } = cenario();
    expect(faltantes).toEqual(['e4', 'e5']);
    expect(carryoverTargets(plan, 0).map((d) => d.id)).toContain('dia-c');
  });

  it('o B aparece normal, sem extras', () => {
    const { passados } = cenario();
    expect(extrasForDay(passados, 'dia-b', cycleStartOf(fila(1, 1), plan, 1))).toEqual([]);
  });

  it('o C aparece com os 2 extras', () => {
    const { passados } = cenario();
    const extras = extrasForDay(passados, 'dia-c', cycleStartOf(fila(2, 2), plan, 2));
    expect(exerciseProgress(plan.days[2]?.exercises ?? [], extras, []).map((p) => [p.exerciseId, p.extra])).toEqual([
      ['c1', false],
      ['e4', true],
      ['e5', true],
    ]);
  });

  it('no próximo A (ciclo novo) eles não aparecem, nem no C do ciclo novo', () => {
    const { passados } = cenario();
    const novoCiclo = cycleStartOf(fila(0, 3), plan, 3);
    expect(extrasForDay(passados, 'dia-a', novoCiclo)).toEqual([]);
    expect(extrasForDay(passados, 'dia-c', novoCiclo)).toEqual([]);
  });
});
