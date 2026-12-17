import { describe, expect, it } from 'vitest';
import { REST_MET, trainingNetKcal, trainingSessionEnergy } from './energy';
import type { SetLog } from './training/types';

/**
 * T-315 (sugestão da Sentinela, onda 2): o descanso medido entra no gasto (D-E1)
 * com um teto, para um cronômetro esquecido não inflar a estimativa:
 *
 *   descanso = min(real, max(2 × (planejado + acréscimos), 300 s))
 *
 * (esquecer o cronômetro 40 min inflava ~26 kcal). Os casos de
 * `energy.rest.test.ts` (T-313) ficam abaixo do teto e não mudam.
 * Contrato inferido:
 * - "planejado" e "acréscimos" são os da própria série (`restPlannedSeconds`,
 *   `restAddedSeconds`, gravados por `finishRest`): o padrão da sessão pode ter
 *   mudado o valor do plano. Sem `restPlannedSeconds` na série, vale o planejado
 *   do exercício (`plannedRestSecondsByExercise`); sem nenhum, só o piso de 300 s.
 * - Sem `restAddedSeconds`, os acréscimos são 0.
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
    loggedAtUtc: em(segundos),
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

describe('teto do descanso real no gasto: min(real, max(2 × (planejado + acréscimos), 300 s))', () => {
  it('cronômetro esquecido 40 min com 1:30 planejado ⇒ conta 300 s (o piso vence 2 × 90 = 180)', () => {
    const r = gasto([serie(0, { restActualSeconds: 2_400, restPlannedSeconds: 90, restAddedSeconds: 0 }), serie(2_430)]);
    expect(r.restSeconds).toBe(300);
  });

  it('o gasto do descanso esquecido é o de 300 s, não o de 40 min', () => {
    const esquecido = gasto([serie(0, { restActualSeconds: 2_400, restPlannedSeconds: 90 }), serie(2_430)]);
    const semDescanso = gasto([serie(0, { restActualSeconds: 0, restPlannedSeconds: 90 }), serie(2_430)]);
    expect(esquecido.kcal.point - semDescanso.kcal.point).toBeCloseTo(trainingNetKcal(REST_MET, KG, 300), 6);
  });

  it('planejado longo: 3:00 + 30 s de acréscimo ⇒ teto 420 s (2 × 210 vence o piso)', () => {
    const r = gasto([serie(0, { restActualSeconds: 500, restPlannedSeconds: 180, restAddedSeconds: 30 }), serie(530)], { [EX]: 180 });
    expect(r.restSeconds).toBe(420);
  });

  it('os acréscimos entram no teto: 1:30 + 90 s ⇒ 2 × 180 = 360 s', () => {
    const r = gasto([serie(0, { restActualSeconds: 1_000, restPlannedSeconds: 90, restAddedSeconds: 90 }), serie(1_030)]);
    expect(r.restSeconds).toBe(360);
  });

  it('real abaixo do teto entra como foi medido', () => {
    const r = gasto([serie(0, { restActualSeconds: 250, restPlannedSeconds: 90, restAddedSeconds: 0 }), serie(280)]);
    expect(r.restSeconds).toBe(250);
  });

  it('real exatamente no teto entra inteiro', () => {
    const r = gasto([serie(0, { restActualSeconds: 420, restPlannedSeconds: 180, restAddedSeconds: 30 }), serie(450)], { [EX]: 180 });
    expect(r.restSeconds).toBe(420);
  });

  it('o planejado gravado na série (padrão da sessão) vale mais que o do plano', () => {
    // Plano: 90 s (teto 300). Série: padrão da sessão 200 s ⇒ teto 400 s.
    const r = gasto([serie(0, { restActualSeconds: 450, restPlannedSeconds: 200, restAddedSeconds: 0 }), serie(480)], { [EX]: 90 });
    expect(r.restSeconds).toBe(400);
  });

  it('sem o planejado na série, usa o planejado do exercício: 200 s ⇒ teto 400 s', () => {
    const r = gasto([serie(0, { restActualSeconds: 1_000 }), serie(1_030)], { [EX]: 200 });
    expect(r.restSeconds).toBe(400);
  });

  it('sem nenhum planejado, o teto é o piso de 300 s', () => {
    const r = gasto([serie(0, { restActualSeconds: 1_000 }), serie(1_030)], {});
    expect(r.restSeconds).toBe(300);
  });

  it('o teto vale para cada série: dois descansos esquecidos somam 2 × 300 s', () => {
    const r = gasto([
      serie(0, { restActualSeconds: 2_400, restPlannedSeconds: 90 }),
      serie(2_430, { restActualSeconds: 2_400, restPlannedSeconds: 90 }),
      serie(4_860),
    ]);
    expect(r.restSeconds).toBe(600);
  });

  it('o trabalho e o volume não mudam com o teto', () => {
    const antes = gasto([serie(0, { restActualSeconds: 100, restPlannedSeconds: 90 }), serie(130)]);
    const depois = gasto([serie(0, { restActualSeconds: 2_400, restPlannedSeconds: 90 }), serie(2_430)]);
    expect(depois.workSeconds).toBe(antes.workSeconds);
    expect(depois.volumeGramReps).toBe(antes.volumeGramReps);
  });
});
