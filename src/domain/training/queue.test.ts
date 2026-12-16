import { describe, expect, it } from 'vitest';
import type { Weekday } from '../types';
import { closeTrainingOccurrence, initialQueueState, nextTrainingOccurrence } from './queue';
import type { TrainingPlan, TrainingQueueState } from './types';

// Calendário de referência (dez/2026): 14 = segunda, 16 = quarta, 18 = sexta,
// 19 = sábado, 21 = segunda, 31 = quinta; 2027-01-04 = segunda.
const SEG_QUA_SEX: Weekday[] = [1, 3, 5];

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

function estado(nextDayIndex: number, advanceCount: number): TrainingQueueState {
  return { planId: 'plano-abc', nextDayIndex, advanceCount };
}

function ocorrenciaObrigatoria(plan: TrainingPlan, state: TrainingQueueState, today: string) {
  const occ = nextTrainingOccurrence(plan, state, today);
  if (!occ) throw new Error('esperava uma ocorrência de treino');
  return occ;
}

describe('initialQueueState', () => {
  it('aponta para o primeiro dia da divisão, sem avanços', () => {
    expect(initialQueueState(planoABC())).toEqual({ planId: 'plano-abc', nextDayIndex: 0, advanceCount: 0 });
  });
});

describe('nextTrainingOccurrence — só a próxima ocorrência existe', () => {
  it('dado treino A pendente, devolve uma única ocorrência e ela é de A', () => {
    const plan = planoABC();
    const occ = ocorrenciaObrigatoria(plan, initialQueueState(plan), '2026-12-16');
    expect(occ).toMatchObject({ planId: 'plano-abc', dayId: 'dia-a', dayLabel: 'A', localDate: '2026-12-16' });
  });

  it('dado treino A pendente, consultar em dias seguintes nunca devolve B nem C', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    for (const hoje of ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-28']) {
      expect(ocorrenciaObrigatoria(plan, state, hoje).dayId).toBe('dia-a');
    }
  });

  it('usa o dia apontado pelo ponteiro (nextDayIndex)', () => {
    const occ = ocorrenciaObrigatoria(planoABC(), estado(2, 5), '2026-12-16');
    expect(occ.dayId).toBe('dia-c');
    expect(occ.dayLabel).toBe('C');
  });

  it('hoje é um dia permitido: a ocorrência é para hoje', () => {
    expect(ocorrenciaObrigatoria(planoABC(), estado(0, 0), '2026-12-14').localDate).toBe('2026-12-14');
  });

  it('dia de descanso: projeta para o próximo dia permitido, não para hoje', () => {
    // 17/12 é quinta (não permitida) → próxima permitida é sexta 18/12.
    expect(ocorrenciaObrigatoria(planoABC(), estado(0, 0), '2026-12-17').localDate).toBe('2026-12-18');
  });

  it('atravessa o fim de semana até a segunda seguinte', () => {
    expect(ocorrenciaObrigatoria(planoABC(), estado(0, 0), '2026-12-19').localDate).toBe('2026-12-21');
  });

  it('atravessa a virada de mês e de ano', () => {
    const plan = planoABC({ allowedWeekdays: [1] });
    expect(ocorrenciaObrigatoria(plan, estado(0, 0), '2026-12-31').localDate).toBe('2027-01-04');
  });

  it('com um único dia permitido na semana, a data nunca fica mais de 6 dias à frente', () => {
    const plan = planoABC({ allowedWeekdays: [0] }); // só domingo
    // 2026-12-14 (segunda) → domingo 2026-12-20.
    expect(ocorrenciaObrigatoria(plan, estado(0, 0), '2026-12-14').localDate).toBe('2026-12-20');
  });

  it('plano sem dias de treino não gera ocorrência', () => {
    const plan = planoABC({ days: [] });
    expect(nextTrainingOccurrence(plan, estado(0, 0), '2026-12-16')).toBeNull();
  });

  it('plano sem dias da semana permitidos não gera ocorrência', () => {
    const plan = planoABC({ allowedWeekdays: [] });
    expect(nextTrainingOccurrence(plan, estado(0, 0), '2026-12-16')).toBeNull();
  });

  it('plano inativo não gera ocorrência', () => {
    const plan = planoABC({ isActive: false });
    expect(nextTrainingOccurrence(plan, estado(0, 0), '2026-12-16')).toBeNull();
  });
});

describe('nextTrainingOccurrence — treino não registrado continua pendente', () => {
  it('dado que não registrei A no dia, no dia seguinte A continua pendente e é reprojetado para o próximo dia permitido', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const naQuarta = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    const naQuinta = ocorrenciaObrigatoria(plan, state, '2026-12-17');
    expect(naQuarta.localDate).toBe('2026-12-16');
    expect(naQuinta.dayId).toBe('dia-a');
    expect(naQuinta.localDate).toBe('2026-12-18');
  });

  it('reprojetar a data mantém a mesma occurrenceKey', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const chaves = ['2026-12-16', '2026-12-17', '2026-12-21', '2027-01-04'].map(
      (hoje) => ocorrenciaObrigatoria(plan, state, hoje).occurrenceKey,
    );
    expect(new Set(chaves).size).toBe(1);
    expect(chaves[0]).not.toBe('');
  });

  it('consultar a próxima ocorrência não altera o estado da fila', () => {
    const plan = planoABC();
    const state = estado(1, 4);
    const copia = { ...state };
    nextTrainingOccurrence(plan, state, '2026-12-16');
    expect(state).toEqual(copia);
  });
});

describe('closeTrainingOccurrence — concluir ou pular avança exatamente uma vez', () => {
  it('quando concluo A, o ponteiro avança para B', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    const novo = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'completed');
    expect(novo).toEqual({ planId: 'plano-abc', nextDayIndex: 1, advanceCount: 1 });
    expect(ocorrenciaObrigatoria(plan, novo, '2026-12-16').dayId).toBe('dia-b');
  });

  it('quando pulo A, o ponteiro também avança para B', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    const novo = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'skipped');
    expect(novo).toEqual({ planId: 'plano-abc', nextDayIndex: 1, advanceCount: 1 });
  });

  it('duplo toque: fechar de novo com a chave antiga não avança uma segunda vez', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const chaveA = ocorrenciaObrigatoria(plan, state, '2026-12-16').occurrenceKey;
    const depoisDoPrimeiro = closeTrainingOccurrence(plan, state, chaveA, 'completed');
    const depoisDoSegundo = closeTrainingOccurrence(plan, depoisDoPrimeiro, chaveA, 'completed');
    expect(depoisDoSegundo).toEqual(depoisDoPrimeiro);
  });

  it('chave desconhecida não avança a fila', () => {
    const plan = planoABC();
    const state = estado(1, 1);
    expect(closeTrainingOccurrence(plan, state, 'chave-que-nao-existe', 'completed')).toEqual(state);
  });

  it('fechar não modifica o objeto de estado recebido', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const copia = { ...state };
    const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'completed');
    expect(state).toEqual(copia);
  });

  it('a fila é circular: depois de C volta para A', () => {
    const plan = planoABC();
    const state = estado(2, 2);
    const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    const novo = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'completed');
    expect(novo.nextDayIndex).toBe(0);
    expect(novo.advanceCount).toBe(3);
    expect(ocorrenciaObrigatoria(plan, novo, '2026-12-16').dayId).toBe('dia-a');
  });

  it('a nova ocorrência depois de avançar tem chave diferente da anterior', () => {
    const plan = planoABC();
    const state = initialQueueState(plan);
    const chaveA = ocorrenciaObrigatoria(plan, state, '2026-12-16').occurrenceKey;
    const novo = closeTrainingOccurrence(plan, state, chaveA, 'completed');
    expect(ocorrenciaObrigatoria(plan, novo, '2026-12-16').occurrenceKey).not.toBe(chaveA);
  });

  it('A da volta seguinte do ciclo tem chave diferente do A anterior', () => {
    const plan = planoABC();
    let state = initialQueueState(plan);
    const chavePrimeiroA = ocorrenciaObrigatoria(plan, state, '2026-12-16').occurrenceKey;
    for (let i = 0; i < 3; i++) {
      const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
      state = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'completed');
    }
    const segundoA = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    expect(segundoA.dayId).toBe('dia-a');
    expect(segundoA.occurrenceKey).not.toBe(chavePrimeiroA);
  });

  it('a chave antiga de A não fecha o A da volta seguinte do ciclo', () => {
    const plan = planoABC();
    let state = initialQueueState(plan);
    const chavePrimeiroA = ocorrenciaObrigatoria(plan, state, '2026-12-16').occurrenceKey;
    for (let i = 0; i < 3; i++) {
      const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
      state = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'completed');
    }
    expect(closeTrainingOccurrence(plan, state, chavePrimeiroA, 'completed')).toEqual(state);
  });

  it('divisão com um único dia continua apontando para ele e conta o avanço', () => {
    const plan = planoABC({ days: [{ id: 'dia-full', label: 'Full body', exercises: [] }] });
    const state = initialQueueState(plan);
    const occ = ocorrenciaObrigatoria(plan, state, '2026-12-16');
    const novo = closeTrainingOccurrence(plan, state, occ.occurrenceKey, 'skipped');
    expect(novo).toEqual({ planId: 'plano-abc', nextDayIndex: 0, advanceCount: 1 });
  });
});
