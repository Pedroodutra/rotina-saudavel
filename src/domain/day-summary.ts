import { formatInTimeZone } from 'date-fns-tz';
import type { EffectiveMeal } from './meal-schedule';
import type { LocalDate } from './types';

/**
 * Painel "Hoje" (H23): o que falta e o que já foi feito. Só descreve; nunca
 * cobra. A mesma linha alimenta a notificação ("Faltam: 750 ml de água · jantar · treino A").
 */

export type DaySummaryTarget = 'water' | 'nutrition' | 'medications' | 'training';

export interface DaySummaryItem {
  target: DaySummaryTarget;
  /** "Água 1.250/2.000 ml", "Refeições 2 de 4", "Treino A pendente", "Almoço · depois do treino". */
  label: string;
  done: boolean;
}

export interface DaySummaryInput {
  date: LocalDate;
  water: { totalMl: number; goalMl?: number };
  meals: readonly EffectiveMeal[];
  /**
   * `done` = tomados; `answered` = ocorrências já respondidas (tomado, tomado
   * atrasado ou não tomado). Ausente ⇒ igual a `done`. Só `done` entra no rótulo;
   * "Faltam" conta só as ocorrências ainda sem resposta.
   */
  medications: { done: number; planned: number; answered?: number };
  training: { label: string; done: boolean } | null;
}

export interface DaySummary {
  items: DaySummaryItem[];
  /** "Faltam: 750 ml de água · jantar · treino A"; `undefined` quando nada falta. */
  pendingLine: string | undefined;
}

const INT_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

function ml(value: number): string {
  return `${INT_FMT.format(value)} ml`;
}

/** Pendente = ainda vai ser comida hoje (no horário do plano ou adiada). */
function isPendingMeal(meal: EffectiveMeal): boolean {
  return meal.state === 'pending' || meal.state === 'postponed';
}

/** Horário efetivo da refeição adiada, no fuso da ocorrência (nunca o do plano). */
function postponedLabel(meal: EffectiveMeal): string {
  const when =
    meal.dueAtUtc === undefined
      ? 'depois do treino'
      : formatInTimeZone(meal.dueAtUtc, meal.occurrence.timeZoneId, 'HH:mm');
  return `${meal.displayLabel} · ${when}`;
}

export function buildDaySummary(input: DaySummaryInput): DaySummary {
  const items: DaySummaryItem[] = [];
  const pending: string[] = [];

  const { totalMl, goalMl } = input.water;
  if (goalMl !== undefined && goalMl > 0) {
    items.push({ target: 'water', label: `Água ${INT_FMT.format(totalMl)}/${ml(goalMl)}`, done: totalMl >= goalMl });
    if (totalMl < goalMl) pending.push(`${ml(goalMl - totalMl)} de água`);
  } else {
    // Sem meta, o item é neutro: feito quando houve algum registro.
    items.push({ target: 'water', label: `Água ${ml(totalMl)}`, done: totalMl > 0 });
  }

  // Refeição juntada a outra não conta: os itens dela foram para a outra.
  const meals = input.meals.filter((m) => m.state !== 'merged');
  if (meals.length > 0) {
    const eaten = meals.filter((m) => m.state === 'eaten').length;
    items.push({ target: 'nutrition', label: `Refeições ${eaten} de ${meals.length}`, done: eaten === meals.length });
    for (const meal of meals) {
      if (meal.state === 'postponed') items.push({ target: 'nutrition', label: postponedLabel(meal), done: false });
    }
    for (const meal of meals) {
      if (isPendingMeal(meal)) pending.push(meal.displayLabel.toLocaleLowerCase('pt-BR'));
    }
  }

  const { done, planned, answered = done } = input.medications;
  if (planned > 0) {
    items.push({ target: 'medications', label: `Remédios ${done} de ${planned}`, done: done >= planned });
    const left = planned - Math.max(done, answered);
    if (left > 0) pending.push(left === 1 ? '1 remédio' : `${left} remédios`);
  }

  if (input.training) {
    const { label, done: trained } = input.training;
    items.push({ target: 'training', label: `Treino ${label} ${trained ? 'feito' : 'pendente'}`, done: trained });
    if (!trained) pending.push(`treino ${label}`);
  }

  return { items, pendingLine: pending.length > 0 ? `Faltam: ${pending.join(' · ')}` : undefined };
}
