import type { LocalDate } from '../types';
import type { TrainingOccurrence, TrainingOutcome, TrainingPlan, TrainingQueueState } from './types';

const MS_PER_DAY = 86_400_000;

/** Chave estável da ocorrência atual: muda só quando a fila avança. */
function occurrenceKeyOf(state: TrainingQueueState): string {
  return `${state.planId}#${state.advanceCount}`;
}

/** `advanceCount` gravado na chave da ocorrência (`<plano>#<n>`); `undefined` se a chave não tiver esse formato. */
export function advanceCountOfKey(occurrenceKey: string): number | undefined {
  const hash = occurrenceKey.lastIndexOf('#');
  if (hash < 0) return undefined;
  const digits = occurrenceKey.slice(hash + 1);
  if (!/^\d+$/.test(digits)) return undefined;
  return Number(digits);
}

/** Data de calendário pura (sem fuso): aritmética em UTC evita efeitos de horário de verão. */
function parseLocalDate(date: LocalDate): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function formatLocalDate(date: Date): LocalDate {
  return date.toISOString().slice(0, 10);
}

/** Primeira data >= `from` cujo dia da semana está em `allowed` (no máximo 6 dias à frente). */
function nextAllowedDate(from: LocalDate, allowed: TrainingPlan['allowedWeekdays']): LocalDate | null {
  const start = parseLocalDate(from);
  const startWeekday = start.getUTCDay();
  for (let offset = 0; offset < 7; offset++) {
    if (allowed.includes(((startWeekday + offset) % 7) as TrainingPlan['allowedWeekdays'][number])) {
      return formatLocalDate(new Date(start.getTime() + offset * MS_PER_DAY));
    }
  }
  return null;
}

/**
 * Fila circular de treinos (plano v2.3, 4.2 "Agenda de treinos"):
 * - só a próxima sessão do ponteiro existe como ocorrência;
 * - sem registro ⇒ continua pendente e é reprojetada para o próximo dia
 *   permitido (>= hoje), mantendo a mesma `occurrenceKey`;
 * - concluir ou pular ⇒ avança exatamente uma vez.
 */
export function nextTrainingOccurrence(
  plan: TrainingPlan,
  state: TrainingQueueState,
  today: LocalDate,
): TrainingOccurrence | null {
  if (!plan.isActive || plan.days.length === 0) return null;
  const day = plan.days[state.nextDayIndex % plan.days.length];
  if (!day) return null;
  const localDate = nextAllowedDate(today, plan.allowedWeekdays);
  if (!localDate) return null;
  return {
    planId: plan.id,
    occurrenceKey: occurrenceKeyOf(state),
    dayId: day.id,
    dayLabel: day.label,
    localDate,
  };
}

/**
 * Fecha a ocorrência atual e devolve o novo estado. Idempotente: se
 * `occurrenceKey` não for a atual (ex.: duplo toque), devolve o estado sem avançar.
 * Concluir e pular avançam igualmente; o desfecho fica registrado na sessão.
 */
export function closeTrainingOccurrence(
  plan: TrainingPlan,
  state: TrainingQueueState,
  occurrenceKey: string,
  _outcome: TrainingOutcome,
): TrainingQueueState {
  if (plan.days.length === 0 || occurrenceKey !== occurrenceKeyOf(state)) return state;
  return {
    planId: state.planId,
    nextDayIndex: (state.nextDayIndex + 1) % plan.days.length,
    advanceCount: state.advanceCount + 1,
  };
}

/** Estado inicial da fila de um plano novo (aponta para o primeiro dia). */
export function initialQueueState(plan: TrainingPlan): TrainingQueueState {
  return { planId: plan.id, nextDayIndex: 0, advanceCount: 0 };
}
