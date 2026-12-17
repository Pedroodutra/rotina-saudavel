import { localDateToDayNumber } from './time';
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
export function streakOf(registeredDates: readonly LocalDate[], today: LocalDate): Streak {
  const todayNumber = localDateToDayNumber(today);
  const days = [...new Set(registeredDates.map(localDateToDayNumber))]
    .filter((d) => d <= todayNumber)
    .sort((a, b) => a - b);

  let best = 0;
  let run = 0;
  let previous: number | undefined;
  for (const day of days) {
    run = previous !== undefined && day === previous + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }

  // A sequência que termina no último dia registrado vale se ele é hoje ou ontem.
  const current = previous !== undefined && previous >= todayNumber - 1 ? run : 0;
  return { current, best };
}
