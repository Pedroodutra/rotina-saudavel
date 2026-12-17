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

export function startRest(_nowUtc: IsoUtc, _plannedSeconds: number): RestClock {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

export function pauseRest(_clock: RestClock, _nowUtc: IsoUtc): RestClock {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

export function resumeRest(_clock: RestClock, _nowUtc: IsoUtc): RestClock {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** "+30 s": 1:30 vira 2:00. */
export function addRest(_clock: RestClock, _seconds?: number): RestClock {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** Muda o valor e reinicia a contagem a partir de agora (zera pausas e acréscimos). */
export function restartRest(_clock: RestClock, _nowUtc: IsoUtc, _plannedSeconds: number): RestClock {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

/** Segundos restantes (nunca negativo). */
export function restRemainingSeconds(_clock: RestClock, _nowUtc: IsoUtc): number {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}

export function finishRest(_clock: RestClock, _nowUtc: IsoUtc): { clock: RestClock; summary: RestSummary } {
  // SCAFFOLD: substituir em T-312
  throw new Error('não implementado');
}
