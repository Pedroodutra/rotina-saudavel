import { describe, expect, it } from 'vitest';
import {
  REST_ADD_STEP_SECONDS,
  addRest,
  finishRest,
  pauseRest,
  restRemainingSeconds,
  restartRest,
  resumeRest,
  startRest,
  type RestClock,
} from './rest';

/**
 * T-312 (H20, D3-8): cronômetro de descanso puro, calculado a partir de instantes.
 * Pausar/retomar (sem pausa dupla), "+30 s" (1:30 ⇒ 2:00), reiniciar com outro
 * valor, restante nunca negativo, real = fim − início − pausas.
 */

const T0 = Date.parse('2026-12-17T18:00:00.000Z');

/** Instante `s` segundos depois de T0. */
function t(s: number): string {
  return new Date(T0 + s * 1000).toISOString();
}

describe('startRest', () => {
  it('começa com o valor escolhido, sem acréscimos nem pausas', () => {
    expect(startRest(t(0), 90)).toEqual({ startedAtUtc: t(0), plannedSeconds: 90, addedSeconds: 0, pauses: [] });
  });

  it('logo no início, o restante é o valor planejado (1:30 = 90 s)', () => {
    expect(restRemainingSeconds(startRest(t(0), 90), t(0))).toBe(90);
  });

  it('o restante cai com o tempo (30 s depois ⇒ 60 s)', () => {
    expect(restRemainingSeconds(startRest(t(0), 90), t(30))).toBe(60);
  });
});

describe('restRemainingSeconds', () => {
  it('nunca é negativo: passado o fim, dá 0', () => {
    expect(restRemainingSeconds(startRest(t(0), 90), t(200))).toBe(0);
  });

  it('exatamente no fim dá 0', () => {
    expect(restRemainingSeconds(startRest(t(0), 90), t(90))).toBe(0);
  });
});

describe('addRest ("+30 s")', () => {
  it('o passo padrão é 30 s', () => {
    expect(REST_ADD_STEP_SECONDS).toBe(30);
  });

  it('aceite: 1:30 vira 2:00 (restante 90 ⇒ 120 s)', () => {
    const relogio = addRest(startRest(t(0), 90));
    expect(restRemainingSeconds(relogio, t(0))).toBe(120);
  });

  it('acumula em addedSeconds e não muda o planejado', () => {
    const relogio = addRest(addRest(startRest(t(0), 90)));
    expect(relogio).toMatchObject({ plannedSeconds: 90, addedSeconds: 60 });
  });

  it('aceita outro valor de acréscimo', () => {
    expect(addRest(startRest(t(0), 90), 15).addedSeconds).toBe(15);
  });

  it('no meio do descanso também soma 30 s ao restante (40 s depois: 50 ⇒ 80)', () => {
    expect(restRemainingSeconds(addRest(startRest(t(0), 90)), t(40))).toBe(80);
  });

  it('não altera o relógio recebido', () => {
    const original = startRest(t(0), 90);
    addRest(original);
    expect(original.addedSeconds).toBe(0);
  });
});

describe('pauseRest / resumeRest', () => {
  it('pausado, o restante fica parado (pausa aos 30 s: 60 s até retomar)', () => {
    const pausado = pauseRest(startRest(t(0), 90), t(30));
    expect(restRemainingSeconds(pausado, t(30))).toBe(60);
    expect(restRemainingSeconds(pausado, t(100))).toBe(60);
  });

  it('retomado, volta a contar de onde parou (retoma aos 100 s; aos 110 s faltam 50)', () => {
    const retomado = resumeRest(pauseRest(startRest(t(0), 90), t(30)), t(100));
    expect(restRemainingSeconds(retomado, t(110))).toBe(50);
  });

  it('pausar registra uma pausa aberta com o instante', () => {
    expect(pauseRest(startRest(t(0), 90), t(30)).pauses).toEqual([{ startedAtUtc: t(30) }]);
  });

  it('retomar fecha a pausa aberta', () => {
    const retomado = resumeRest(pauseRest(startRest(t(0), 90), t(30)), t(100));
    expect(retomado.pauses).toEqual([{ startedAtUtc: t(30), endedAtUtc: t(100) }]);
  });

  it('sem pausa dupla: pausar o que já está pausado não abre outra pausa', () => {
    const duasVezes = pauseRest(pauseRest(startRest(t(0), 90), t(30)), t(40));
    expect(duasVezes.pauses).toEqual([{ startedAtUtc: t(30) }]);
  });

  it('retomar o que não está pausado não muda nada', () => {
    const relogio = startRest(t(0), 90);
    expect(resumeRest(relogio, t(10))).toEqual(relogio);
  });

  it('várias pausas se somam (10 s + 20 s pausados: aos 60 s faltam 60)', () => {
    let r: RestClock = startRest(t(0), 90);
    r = pauseRest(r, t(10));
    r = resumeRest(r, t(20));
    r = pauseRest(r, t(30));
    r = resumeRest(r, t(50));
    expect(restRemainingSeconds(r, t(60))).toBe(60);
  });

  it('não altera o relógio recebido', () => {
    const original = startRest(t(0), 90);
    pauseRest(original, t(10));
    expect(original.pauses).toEqual([]);
  });
});

describe('restartRest (mudar o valor e reiniciar)', () => {
  it('a contagem recomeça agora com o novo valor', () => {
    const r = restartRest(startRest(t(0), 90), t(40), 120);
    expect(restRemainingSeconds(r, t(40))).toBe(120);
    expect(r.startedAtUtc).toBe(t(40));
  });

  it('zera acréscimos e pausas', () => {
    let r: RestClock = addRest(startRest(t(0), 90));
    r = pauseRest(r, t(10));
    r = restartRest(r, t(20), 60);
    expect(r).toEqual({ startedAtUtc: t(20), plannedSeconds: 60, addedSeconds: 0, pauses: [] });
  });
});

describe('finishRest', () => {
  it('aceite: padrão 1:30 + "+30 s", terminado aos 2:00 ⇒ real 120 s, planejado 90, acréscimo 30', () => {
    const { summary } = finishRest(addRest(startRest(t(0), 90)), t(120));
    expect(summary).toEqual({ plannedSeconds: 90, addedSeconds: 30, actualSeconds: 120 });
  });

  it('marca o fim no relógio', () => {
    expect(finishRest(startRest(t(0), 90), t(95)).clock.finishedAtUtc).toBe(t(95));
  });

  it('real = fim − início − pausas (pausa de 70 s, fim aos 130 s ⇒ 60 s)', () => {
    let r: RestClock = startRest(t(0), 90);
    r = pauseRest(r, t(30));
    r = resumeRest(r, t(100));
    expect(finishRest(r, t(130)).summary.actualSeconds).toBe(60);
  });

  it('terminar pausado desconta a pausa até o fim (pausa aos 40 s, fim aos 100 s ⇒ 40 s)', () => {
    const r = pauseRest(startRest(t(0), 90), t(40));
    expect(finishRest(r, t(100)).summary.actualSeconds).toBe(40);
  });

  it('terminar antes do planejado registra o tempo real menor (fim aos 45 s ⇒ 45 s)', () => {
    expect(finishRest(startRest(t(0), 90), t(45)).summary.actualSeconds).toBe(45);
  });

  it('descansar além do planejado registra o tempo real maior (fim aos 150 s ⇒ 150 s)', () => {
    expect(finishRest(startRest(t(0), 90), t(150)).summary.actualSeconds).toBe(150);
  });

  it('depois de reiniciar, o real conta a partir do reinício', () => {
    const r = restartRest(startRest(t(0), 90), t(30), 60);
    expect(finishRest(r, t(90)).summary).toEqual({ plannedSeconds: 60, addedSeconds: 0, actualSeconds: 60 });
  });
});
