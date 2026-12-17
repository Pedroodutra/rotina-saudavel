import type { LocalDate } from './types';

/**
 * Dias seguidos (H23), opcional e desligado por padrão. "Dia registrado" = pelo
 * menos um registro de qualquer módulo naquele dia local. Um dia sem registro
 * só encerra a sequência atual: nada de mensagem de culpa, e a melhor fica.
 */
export interface Streak {
  current: number;
  best: number;
}

/** `current` conta até hoje, ou até ontem se hoje ainda não tem registro. */
export function streakOf(_registeredDates: readonly LocalDate[], _today: LocalDate): Streak {
  // SCAFFOLD: substituir em T-319
  throw new Error('não implementado');
}
