import { describe, expect, it } from 'vitest';
import { REST_MET, trainingNetKcal, trainingSessionEnergy } from './energy';
import type { SetLog } from './training/types';

/**
 * T-313 (H20, D3-8): o gasto por série (D-E1) usa o descanso real gravado na
 * série (`restActualSeconds`, preenchido por `finishRest`) quando ele existe.
 * Sem ele, continua o cálculo antigo (intervalo entre séries com o teto de 2× o
 * planejado), e os testes do corte 2 não mudam.
 * As séries são `SetLog` (o tipo gravado): `trainingSessionEnergy` recebe as séries
 * da sessão como estão no banco.
 */

const KG = 80;
const EX = 'supino';
const T0 = Date.parse('2026-12-17T10:00:00.000Z');

function em(segundos: number): string {
  return new Date(T0 + segundos * 1000).toISOString();
}

let seq = 0;
function serie(segundos: number, extra: Partial<SetLog> = {}): SetLog {
  seq += 1;
  return {
    id: `s-${seq}`,
    sessionId: 'sessao',
    exerciseId: EX,
    exerciseNameSnapshot: 'Supino',
    trackingModeSnapshot: 'weight_reps',
    setIndex: seq,
    loadGrams: 40_000,
    reps: 10,
    isWarmup: false,
    loggedAtUtc: segundos < 0 ? '' : em(segundos),
    ...extra,
  };
}

function gasto(sets: SetLog[], plannedRest: Record<string, number | undefined> = { [EX]: 90 }) {
  return trainingSessionEnergy({
    sets,
    secondsPerRepByExercise: { [EX]: 3 },
    plannedRestSecondsByExercise: plannedRest,
    bestE1rmGramsByExercise: {},
    weightKg: KG,
  });
}

describe('trainingSessionEnergy com o descanso real da série (D-E1, corte 3)', () => {
  it('usa restActualSeconds da série anterior no lugar do intervalo entre séries', () => {
    // Intervalo de 300 s (− 30 s de trabalho = 270 s, teto 180 s); real gravado: 120 s.
    const r = gasto([serie(0, { restActualSeconds: 120 }), serie(300)]);
    expect(r.restSeconds).toBe(120);
  });

  it('aceite H20: "+30 s" sobre 1:30 ⇒ 120 s de descanso entram no gasto com o MET de descanso', () => {
    const com = gasto([serie(0, { restActualSeconds: 120, restPlannedSeconds: 90, restAddedSeconds: 30 }), serie(150)]);
    const trabalho = gasto([serie(0, { restActualSeconds: 0 }), serie(150)]);
    expect(com.kcal.point - trabalho.kcal.point).toBeCloseTo(trainingNetKcal(REST_MET, KG, 120), 6);
  });

  it('restActualSeconds = 0 conta como zero de descanso (não cai no intervalo)', () => {
    expect(gasto([serie(0, { restActualSeconds: 0 }), serie(300)]).restSeconds).toBe(0);
  });

  it('o descanso real não é cortado pelo teto de 2× o planejado (é medido)', () => {
    // Planejado 60 s ⇒ teto antigo 120 s; real medido 150 s.
    expect(gasto([serie(0, { restActualSeconds: 150 }), serie(400)], { [EX]: 60 }).restSeconds).toBe(150);
  });

  it('sem horário de registro, usa o real em vez do planejado', () => {
    expect(gasto([serie(-1, { restActualSeconds: 75 }), serie(-1)]).restSeconds).toBe(75);
  });

  it('mistura: séries com e sem descanso real somam cada uma pela sua regra', () => {
    // 1→2: real 100 s. 2→3: intervalo 330 − 200 = 130 s − 30 s de trabalho = 100 s (abaixo do teto 180 s).
    const r = gasto([serie(0, { restActualSeconds: 100 }), serie(200), serie(330)]);
    expect(r.restSeconds).toBe(200);
  });

  it('sem restActualSeconds em nenhuma série, o resultado é o do corte 2', () => {
    // Intervalo 150 − 30 = 120 s; teto 180 s.
    expect(gasto([serie(0), serie(150)]).restSeconds).toBe(120);
  });

  it('o trabalho e o volume não mudam com o descanso real', () => {
    const antes = gasto([serie(0), serie(300)]);
    const depois = gasto([serie(0, { restActualSeconds: 120 }), serie(300)]);
    expect(depois.workSeconds).toBe(antes.workSeconds);
    expect(depois.volumeGramReps).toBe(antes.volumeGramReps);
  });
});
