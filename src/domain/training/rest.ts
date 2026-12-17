import type { IsoUtc } from '../types';

/**
 * Cronômetro de descanso da execução (H20). Estado puro calculado a partir de
 * instantes gravados (sobrevive a recarregar), como o Foco do corte 2.
 * Pausar, retomar, "+30 s" e "mudar o valor e reiniciar" são transições.
 */

export const REST_ADD_STEP_SECONDS = 30;

export interface RestPause {
  startedAtUtc: IsoUtc;
  endedAtUtc?: IsoUtc;
}

export interface RestClock {
  /** Início da contagem atual (reiniciar move este instante). */
  startedAtUtc: IsoUtc;
  /** Valor escolhido (planejado ou o da sessão), em segundos. */
  plannedSeconds: number;
  /** Soma dos "+30 s". */
  addedSeconds: number;
  pauses: RestPause[];
  /** Presente quando o descanso terminou (próxima série ou concluir). */
  finishedAtUtc?: IsoUtc;
}

export interface RestSummary {
  plannedSeconds: number;
  addedSeconds: number;
  /** Tempo realmente descansado: fim − início − pausas. */
  actualSeconds: number;
}

function ms(iso: IsoUtc): number {
  return Date.parse(iso);
}

function isPaused(clock: RestClock): boolean {
  return clock.pauses.some((p) => p.endedAtUtc === undefined);
}

/** Instante até onde o relógio conta: o fim gravado, se já terminou; senão, agora. */
function effectiveEnd(clock: RestClock, nowUtc: IsoUtc): number {
  return clock.finishedAtUtc === undefined ? ms(nowUtc) : Math.min(ms(nowUtc), ms(clock.finishedAtUtc));
}

/** Milissegundos de pausa até `endMs` (a pausa aberta conta até `endMs`). */
function pausedMs(clock: RestClock, endMs: number): number {
  return clock.pauses.reduce((sum, p) => {
    const start = ms(p.startedAtUtc);
    const end = Math.min(p.endedAtUtc === undefined ? endMs : ms(p.endedAtUtc), endMs);
    return sum + Math.max(0, end - start);
  }, 0);
}

/** Milissegundos efetivamente contados (início até `endMs`, menos as pausas). */
function elapsedMs(clock: RestClock, endMs: number): number {
  return Math.max(0, endMs - ms(clock.startedAtUtc) - pausedMs(clock, endMs));
}

export function startRest(nowUtc: IsoUtc, plannedSeconds: number): RestClock {
  return { startedAtUtc: nowUtc, plannedSeconds, addedSeconds: 0, pauses: [] };
}

/** Pausar o que já está pausado (ou terminado) não muda nada: sem pausa dupla. */
export function pauseRest(clock: RestClock, nowUtc: IsoUtc): RestClock {
  if (isPaused(clock) || clock.finishedAtUtc !== undefined) return clock;
  return { ...clock, pauses: [...clock.pauses, { startedAtUtc: nowUtc }] };
}

/** Retomar o que não está pausado não muda nada. */
export function resumeRest(clock: RestClock, nowUtc: IsoUtc): RestClock {
  if (!isPaused(clock)) return clock;
  return { ...clock, pauses: clock.pauses.map((p) => (p.endedAtUtc === undefined ? { ...p, endedAtUtc: nowUtc } : p)) };
}

/** "+30 s": 1:30 vira 2:00. */
export function addRest(clock: RestClock, seconds: number = REST_ADD_STEP_SECONDS): RestClock {
  return { ...clock, addedSeconds: clock.addedSeconds + seconds };
}

/** Muda o valor e reinicia a contagem a partir de agora (zera pausas e acréscimos). */
export function restartRest(_clock: RestClock, nowUtc: IsoUtc, plannedSeconds: number): RestClock {
  return startRest(nowUtc, plannedSeconds);
}

/** Segundos restantes (nunca negativo). Arredonda para cima: 0 só quando acabou de fato. */
export function restRemainingSeconds(clock: RestClock, nowUtc: IsoUtc): number {
  const totalMs = (clock.plannedSeconds + clock.addedSeconds) * 1000;
  return Math.max(0, Math.ceil((totalMs - elapsedMs(clock, effectiveEnd(clock, nowUtc))) / 1000));
}

/**
 * Encerra o descanso: fecha a pausa aberta no fim e resume planejado, acréscimos e
 * o tempo real (fim − início − pausas, em segundos inteiros). Encerrar de novo
 * mantém o primeiro fim.
 */
export function finishRest(clock: RestClock, nowUtc: IsoUtc): { clock: RestClock; summary: RestSummary } {
  const finishedAtUtc = clock.finishedAtUtc ?? nowUtc;
  const finished: RestClock = { ...resumeRest(clock, finishedAtUtc), finishedAtUtc };
  return {
    clock: finished,
    summary: {
      plannedSeconds: clock.plannedSeconds,
      addedSeconds: clock.addedSeconds,
      actualSeconds: Math.round(elapsedMs(finished, ms(finishedAtUtc)) / 1000),
    },
  };
}
