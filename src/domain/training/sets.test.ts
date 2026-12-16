import { describe, expect, it } from 'vitest';
import {
  restRemainingSeconds,
  startRestTimer,
  suggestLastValues,
  suggestProgression,
  validateSetLog,
  workingSetCount,
} from './sets';
import type { PlanExercise, SetLog } from './types';

let contador = 0;

function serie(overrides: Partial<SetLog> = {}): SetLog {
  contador += 1;
  return {
    id: `serie-${contador}`,
    sessionId: 'sessao-1',
    exerciseId: 'supino',
    exerciseNameSnapshot: 'Supino reto',
    trackingModeSnapshot: 'weight_reps',
    setIndex: contador,
    loadGrams: 40000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: '2026-12-16T11:00:00.000Z',
    ...overrides,
  };
}

/** Série de `bodyweight_reps` sem carga adicional. */
function serieCorporal(overrides: Partial<SetLog> = {}): SetLog {
  const { loadGrams: _semCarga, ...base } = serie({ trackingModeSnapshot: 'bodyweight_reps' });
  return { ...base, ...overrides };
}

/** Série de `duration_seconds`: só duração, sem carga e sem repetições. */
function serieDuracao(durationSeconds: number): SetLog {
  const { loadGrams: _c, reps: _r, ...base } = serie({ trackingModeSnapshot: 'duration_seconds' });
  return { ...base, durationSeconds };
}

function esperaInvalido(set: SetLog) {
  const r = validateSetLog(set);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
}

describe('validateSetLog — weight_reps', () => {
  it('aceita carga e repetições', () => {
    expect(validateSetLog(serie({ loadGrams: 40000, reps: 10 }))).toEqual({ ok: true });
  });

  it('aceita RIR opcional', () => {
    expect(validateSetLog(serie({ rir: 2 }))).toEqual({ ok: true });
  });

  it('rejeita sem carga', () => {
    const { loadGrams: _c, ...semCarga } = serie();
    esperaInvalido(semCarga);
  });

  it('rejeita sem repetições', () => {
    const { reps: _r, ...semReps } = serie();
    esperaInvalido(semReps);
  });

  it('rejeita duração junto de carga e repetições', () => {
    esperaInvalido(serie({ durationSeconds: 30 }));
  });

  it('rejeita carga negativa', () => {
    esperaInvalido(serie({ loadGrams: -1000 }));
  });

  it('rejeita repetições negativas', () => {
    esperaInvalido(serie({ reps: -3 }));
  });

  it('rejeita repetições fracionadas', () => {
    esperaInvalido(serie({ reps: 8.5 }));
  });

  it('rejeita RIR negativo', () => {
    esperaInvalido(serie({ rir: -1 }));
  });
});

describe('validateSetLog — bodyweight_reps', () => {
  it('aceita só repetições, sem carga adicional', () => {
    expect(validateSetLog(serieCorporal({ reps: 12 }))).toEqual({ ok: true });
  });

  it('aceita carga adicional opcional', () => {
    expect(validateSetLog(serieCorporal({ reps: 8, loadGrams: 10000 }))).toEqual({ ok: true });
  });

  it('rejeita sem repetições', () => {
    const { reps: _r, ...semReps } = serieCorporal();
    esperaInvalido(semReps);
  });

  it('rejeita duração', () => {
    esperaInvalido(serieCorporal({ durationSeconds: 30 }));
  });
});

describe('validateSetLog — duration_seconds', () => {
  it('aceita só duração', () => {
    expect(validateSetLog(serieDuracao(45))).toEqual({ ok: true });
  });

  it('rejeita sem duração', () => {
    const { durationSeconds: _d, ...semDuracao } = serieDuracao(45);
    esperaInvalido(semDuracao);
  });

  it('rejeita duração zero', () => {
    esperaInvalido(serieDuracao(0));
  });

  it('rejeita duração negativa', () => {
    esperaInvalido(serieDuracao(-10));
  });

  it('rejeita carga', () => {
    esperaInvalido({ ...serieDuracao(45), loadGrams: 5000 });
  });

  it('rejeita repetições', () => {
    esperaInvalido({ ...serieDuracao(45), reps: 10 });
  });
});

describe('suggestLastValues', () => {
  it('sem histórico do exercício devolve null', () => {
    expect(suggestLastValues([], 'supino')).toBeNull();
  });

  it('ignora séries de outros exercícios', () => {
    const historico = [serie({ exerciseId: 'agachamento', loadGrams: 80000, reps: 5 })];
    expect(suggestLastValues(historico, 'supino')).toBeNull();
  });

  it('sugere carga e repetições da série mais recente do exercício', () => {
    const historico = [
      serie({ loadGrams: 37500, reps: 12, loggedAtUtc: '2026-12-10T11:00:00.000Z' }),
      serie({ loadGrams: 40000, reps: 9, loggedAtUtc: '2026-12-14T11:00:00.000Z' }),
      serie({ exerciseId: 'agachamento', loadGrams: 80000, reps: 5, loggedAtUtc: '2026-12-15T11:00:00.000Z' }),
    ];
    expect(suggestLastValues(historico, 'supino')).toEqual({ loadGrams: 40000, reps: 9 });
  });

  it('usa o instante do registro, não a ordem do array', () => {
    const historico = [
      serie({ loadGrams: 40000, reps: 9, loggedAtUtc: '2026-12-14T11:00:00.000Z' }),
      serie({ loadGrams: 37500, reps: 12, loggedAtUtc: '2026-12-10T11:00:00.000Z' }),
    ];
    expect(suggestLastValues(historico, 'supino')).toEqual({ loadGrams: 40000, reps: 9 });
  });

  it('não sugere valores de aquecimento', () => {
    const historico = [
      serie({ loadGrams: 40000, reps: 9, loggedAtUtc: '2026-12-14T11:00:00.000Z' }),
      serie({ loadGrams: 20000, reps: 15, isWarmup: true, loggedAtUtc: '2026-12-16T10:55:00.000Z' }),
    ];
    expect(suggestLastValues(historico, 'supino')).toEqual({ loadGrams: 40000, reps: 9 });
  });

  it('para duration_seconds sugere a duração', () => {
    const prancha = { ...serieDuracao(60), exerciseId: 'prancha' };
    expect(suggestLastValues([prancha], 'prancha')).toEqual({ durationSeconds: 60 });
  });

  it('não modifica o histórico recebido', () => {
    const historico = [
      serie({ loggedAtUtc: '2026-12-14T11:00:00.000Z' }),
      serie({ loggedAtUtc: '2026-12-10T11:00:00.000Z' }),
    ];
    const ids = historico.map((s) => s.id);
    suggestLastValues(historico, 'supino');
    expect(historico.map((s) => s.id)).toEqual(ids);
  });
});

describe('workingSetCount — aquecimento não conta no volume', () => {
  it('lista vazia tem zero séries de trabalho', () => {
    expect(workingSetCount([])).toBe(0);
  });

  it('conta só as séries que não são aquecimento', () => {
    const sets = [serie({ isWarmup: true }), serie({ isWarmup: true }), serie(), serie(), serie()];
    expect(workingSetCount(sets)).toBe(3);
  });

  it('só aquecimento resulta em zero', () => {
    expect(workingSetCount([serie({ isWarmup: true })])).toBe(0);
  });
});

describe('suggestProgression — dupla progressão só sugere', () => {
  const supino3x8a12: PlanExercise = { exerciseId: 'supino', plannedSets: 3, repMin: 8, repMax: 12 };

  function sessaoNoTopo(): SetLog[] {
    return [serie({ reps: 12 }), serie({ reps: 12 }), serie({ reps: 12 })];
  }

  it('todas as séries no limite superior: sugere o menor incremento', () => {
    expect(suggestProgression(supino3x8a12, 'weight_reps', sessaoNoTopo(), 2500)).toEqual({
      exerciseId: 'supino',
      currentLoadGrams: 40000,
      suggestedLoadGrams: 42500,
    });
  });

  it('séries acima do limite superior também contam como atingidas', () => {
    const sets = [serie({ reps: 13 }), serie({ reps: 12 }), serie({ reps: 14 })];
    expect(suggestProgression(supino3x8a12, 'weight_reps', sets, 2500)?.suggestedLoadGrams).toBe(42500);
  });

  it('uma série abaixo do limite superior: não sugere', () => {
    const sets = [serie({ reps: 12 }), serie({ reps: 11 }), serie({ reps: 12 })];
    expect(suggestProgression(supino3x8a12, 'weight_reps', sets, 2500)).toBeNull();
  });

  it('aquecimento com poucas repetições não impede a sugestão', () => {
    const sets = [serie({ reps: 5, loadGrams: 20000, isWarmup: true }), ...sessaoNoTopo()];
    expect(suggestProgression(supino3x8a12, 'weight_reps', sets, 2500)).toEqual({
      exerciseId: 'supino',
      currentLoadGrams: 40000,
      suggestedLoadGrams: 42500,
    });
  });

  it('menos séries de trabalho que as planejadas: não sugere', () => {
    const sets = [serie({ reps: 12 }), serie({ reps: 12 })];
    expect(suggestProgression(supino3x8a12, 'weight_reps', sets, 2500)).toBeNull();
  });

  it('sessão sem séries: não sugere', () => {
    expect(suggestProgression(supino3x8a12, 'weight_reps', [], 2500)).toBeNull();
  });

  it('RIR abaixo do configurado em alguma série: não sugere', () => {
    const plan: PlanExercise = { ...supino3x8a12, targetRir: 2 };
    const sets = [serie({ reps: 12, rir: 2 }), serie({ reps: 12, rir: 0 }), serie({ reps: 12, rir: 2 })];
    expect(suggestProgression(plan, 'weight_reps', sets, 2500)).toBeNull();
  });

  it('RIR mantido em todas as séries: sugere', () => {
    const plan: PlanExercise = { ...supino3x8a12, targetRir: 2 };
    const sets = [serie({ reps: 12, rir: 2 }), serie({ reps: 12, rir: 3 }), serie({ reps: 12, rir: 2 })];
    expect(suggestProgression(plan, 'weight_reps', sets, 2500)?.suggestedLoadGrams).toBe(42500);
  });

  it('bodyweight_reps: nunca sugere progressão de carga', () => {
    const sets = [serieCorporal({ reps: 12 }), serieCorporal({ reps: 12 }), serieCorporal({ reps: 12 })];
    expect(suggestProgression(supino3x8a12, 'bodyweight_reps', sets, 2500)).toBeNull();
  });

  it('duration_seconds: nunca sugere progressão de carga', () => {
    const sets = [serieDuracao(60), serieDuracao(60), serieDuracao(60)];
    expect(suggestProgression(supino3x8a12, 'duration_seconds', sets, 2500)).toBeNull();
  });

  it('sem incremento de carga configurado: não sugere', () => {
    expect(suggestProgression(supino3x8a12, 'weight_reps', sessaoNoTopo(), undefined)).toBeNull();
  });

  it('incremento zero: não sugere', () => {
    expect(suggestProgression(supino3x8a12, 'weight_reps', sessaoNoTopo(), 0)).toBeNull();
  });

  it('exercício sem faixa de repetições (sem repMax): não sugere', () => {
    const semFaixa: PlanExercise = { exerciseId: 'supino', plannedSets: 3 };
    expect(suggestProgression(semFaixa, 'weight_reps', sessaoNoTopo(), 2500)).toBeNull();
  });

  it('nunca aplica sozinha: não altera o exercício do plano nem as séries', () => {
    const plan: PlanExercise = { ...supino3x8a12 };
    const sets = sessaoNoTopo();
    const copiaPlano = structuredClone(plan);
    const copiaSeries = structuredClone(sets);
    suggestProgression(plan, 'weight_reps', sets, 2500);
    expect(plan).toEqual(copiaPlano);
    expect(sets).toEqual(copiaSeries);
  });
});

describe('timer de descanso com instantes absolutos', () => {
  const inicio = '2026-12-16T11:00:00.000Z';

  it('startRestTimer guarda início e fim absolutos', () => {
    expect(startRestTimer(inicio, 90)).toEqual({
      startedAtUtc: '2026-12-16T11:00:00.000Z',
      endsAtUtc: '2026-12-16T11:01:30.000Z',
    });
  });

  it('fim do timer atravessa a hora corretamente', () => {
    expect(startRestTimer('2026-12-16T11:59:00.000Z', 120).endsAtUtc).toBe('2026-12-16T12:01:00.000Z');
  });

  it('no instante do início restam todos os segundos', () => {
    expect(restRemainingSeconds(startRestTimer(inicio, 90), inicio)).toBe(90);
  });

  it('no meio do descanso resta a diferença até o fim', () => {
    expect(restRemainingSeconds(startRestTimer(inicio, 90), '2026-12-16T11:00:30.000Z')).toBe(60);
  });

  it('exatamente no fim resta zero', () => {
    expect(restRemainingSeconds(startRestTimer(inicio, 90), '2026-12-16T11:01:30.000Z')).toBe(0);
  });

  it('ao voltar depois do fim mostra zero, sem tempo extra negativo', () => {
    expect(restRemainingSeconds(startRestTimer(inicio, 90), '2026-12-16T11:05:00.000Z')).toBe(0);
  });

  it('muito tempo depois (outro dia) continua zero', () => {
    expect(restRemainingSeconds(startRestTimer(inicio, 90), '2026-12-17T08:00:00.000Z')).toBe(0);
  });

  it('o cálculo depende só de ends_at e do agora (timer persistido e recarregado)', () => {
    const recarregado = { startedAtUtc: inicio, endsAtUtc: '2026-12-16T11:02:00.000Z' };
    expect(restRemainingSeconds(recarregado, '2026-12-16T11:01:00.000Z')).toBe(60);
  });
});
