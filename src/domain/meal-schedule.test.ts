import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEAL_REMINDERS_MINUTES,
  MEAL_NOTIFICATION_WINDOW_MINUTES,
  effectiveMeals,
  mealTimeLabel,
  mergedLabel,
  nextMealAfter,
  upcomingMeal,
  type EffectiveMeal,
  type MealDayStatus,
  type MealSchedule,
} from './meal-schedule';
import type { MealTemplateItem, MealType } from './nutrition';
import type { IsoUtc, LocalTime, Occurrence } from './types';

/**
 * T-317 (H22/H23): refeições com horário no domínio.
 * `effectiveMeals` aplica adiamentos, "depois do treino" e junções;
 * `upcomingMeal` usa a janela de 15 min da notificação; `nextMealAfter` acha o
 * destino de "Juntar com a próxima".
 */

const SP = 'America/Sao_Paulo';
const DIA = '2026-12-17';
const AGORA = '2026-12-17T12:00:00.000Z';

/** Hora local de São Paulo (UTC−3, sem horário de verão) no dia 17/12/2026 → UTC. */
function sp(hhmm: LocalTime): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 17, (h ?? 0) + 3, m ?? 0)).toISOString();
}

function item(nome: string, gramas: number): MealTemplateItem {
  return {
    foodId: `f-${nome}`,
    foodNameSnapshot: nome,
    baseQuantityMilliSnapshot: 100_000,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: { energyMilliKcal: 100_000, proteinMg: 1_000, carbsMg: 1_000, fatMg: 1_000 },
    defaultQuantityMilli: gramas * 1_000,
  };
}

function horario(id: string, label: string, mealType: MealType, itens: MealTemplateItem[]): MealSchedule {
  return {
    id,
    recurrencePlanId: `rp-${id}`,
    mealType,
    label,
    plannedItems: itens,
    remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
    createdAtUtc: AGORA,
    updatedAtUtc: AGORA,
  };
}

function ocorrencia(s: MealSchedule, hhmm: LocalTime): Occurrence {
  return {
    planId: s.recurrencePlanId,
    moduleType: 'meal',
    occurrenceKey: `${s.recurrencePlanId}#${DIA}T${hhmm}`,
    localDate: DIA,
    localTime: hhmm,
    resolvedLocalTime: hhmm,
    scheduledAtUtc: sp(hhmm),
    timeZoneId: SP,
  };
}

function estado(scheduleId: string, state: MealDayStatus['state'], extra: Partial<MealDayStatus> = {}): MealDayStatus {
  return { id: `st-${scheduleId}`, scheduleId, localDate: DIA, state, updatedAtUtc: AGORA, ...extra };
}

const CAFE = horario('cafe', 'Café da manhã', 'breakfast', [item('Pão', 50)]);
const ALMOCO = horario('almoco', 'Almoço', 'lunch', [item('Arroz', 150), item('Feijão', 100)]);
const LANCHE = horario('lanche', 'Lanche', 'snack', [item('Banana', 90)]);
const JANTAR = horario('jantar', 'Jantar', 'dinner', [item('Sopa', 300)]);

const TODOS = [CAFE, ALMOCO, LANCHE, JANTAR];
const OCORRENCIAS = [ocorrencia(CAFE, '07:30'), ocorrencia(ALMOCO, '12:30'), ocorrencia(LANCHE, '16:00'), ocorrencia(JANTAR, '19:30')];

function refeicoes(statuses: MealDayStatus[] = [], workoutEndsAtUtc: Record<string, IsoUtc | undefined> = {}): EffectiveMeal[] {
  return effectiveMeals({ schedules: TODOS, occurrences: OCORRENCIAS, statuses, workoutEndsAtUtc });
}

function de(meals: EffectiveMeal[], id: string): EffectiveMeal {
  const m = meals.find((x) => x.schedule.id === id);
  if (!m) throw new Error(`refeição ${id} ausente`);
  return m;
}

// ---------------------------------------------------------------------------
// effectiveMeals
// ---------------------------------------------------------------------------

describe('effectiveMeals', () => {
  it('uma refeição por ocorrência do dia, na ordem do horário', () => {
    expect(refeicoes().map((m) => m.schedule.id)).toEqual(['cafe', 'almoco', 'lanche', 'jantar']);
  });

  it('sem estado no dia: pendente, no horário do plano, com o nome e os itens planejados', () => {
    expect(de(refeicoes(), 'almoco')).toMatchObject({
      state: 'pending',
      dueAtUtc: sp('12:30'),
      displayLabel: 'Almoço',
      items: ALMOCO.plannedItems,
      afterWorkout: false,
    });
  });

  it('a ocorrência fica junto da refeição', () => {
    expect(de(refeicoes(), 'almoco').occurrence).toEqual(ocorrencia(ALMOCO, '12:30'));
  });

  it('"Já comi" ⇒ eaten', () => {
    expect(de(refeicoes([estado('almoco', 'eaten', { mealRecordId: 'mr1' })]), 'almoco').state).toBe('eaten');
  });

  it('adiada para um horário ⇒ postponed, com o horário novo', () => {
    const m = de(refeicoes([estado('almoco', 'postponed', { postponedToUtc: sp('13:00') })]), 'almoco');
    expect(m).toMatchObject({ state: 'postponed', dueAtUtc: sp('13:00'), afterWorkout: false });
  });

  it('"depois do treino" com o treino já terminado ⇒ horário = fim do treino', () => {
    const m = de(
      refeicoes([estado('almoco', 'postponed', { afterWorkoutSessionId: 'ws1' })], { ws1: sp('13:10') }),
      'almoco',
    );
    expect(m).toMatchObject({ state: 'postponed', dueAtUtc: sp('13:10'), afterWorkout: true });
  });

  it('"depois do treino" com o treino em andamento ⇒ sem horário ainda (dueAtUtc undefined)', () => {
    const m = de(refeicoes([estado('almoco', 'postponed', { afterWorkoutSessionId: 'ws1' })], { ws1: undefined }), 'almoco');
    expect(m.afterWorkout).toBe(true);
    expect(m.dueAtUtc).toBeUndefined();
  });

  it('juntar o lanche com o jantar: o lanche fica merged', () => {
    const meals = refeicoes([estado('lanche', 'merged', { mergedIntoScheduleId: 'jantar' })]);
    expect(de(meals, 'lanche').state).toBe('merged');
  });

  it('juntar o lanche com o jantar: o jantar vira "Jantar (com lanche)" com os itens das duas', () => {
    const jantar = de(refeicoes([estado('lanche', 'merged', { mergedIntoScheduleId: 'jantar' })]), 'jantar');
    expect(jantar.displayLabel).toBe('Jantar (com lanche)');
    expect(jantar.items).toEqual([...JANTAR.plannedItems, ...LANCHE.plannedItems]);
    expect(jantar.state).toBe('pending');
  });

  it('depois de juntar, só uma das duas continua pendente', () => {
    const meals = refeicoes([estado('lanche', 'merged', { mergedIntoScheduleId: 'jantar' })]);
    const pendentesNoite = meals.filter((m) => ['lanche', 'jantar'].includes(m.schedule.id) && m.state === 'pending');
    expect(pendentesNoite.map((m) => m.displayLabel)).toEqual(['Jantar (com lanche)']);
  });

  it('estado de outro dia não vale para hoje', () => {
    expect(de(refeicoes([estado('almoco', 'eaten', { localDate: '2026-12-16' })]), 'almoco').state).toBe('pending');
  });

  it('ocorrência sem horário de refeição correspondente é ignorada', () => {
    const estranha: Occurrence = { ...ocorrencia(ALMOCO, '10:00'), planId: 'rp-desconhecido', occurrenceKey: 'x' };
    const meals = effectiveMeals({ schedules: TODOS, occurrences: [...OCORRENCIAS, estranha], statuses: [], workoutEndsAtUtc: {} });
    expect(meals).toHaveLength(4);
  });

  it('não altera os itens planejados do horário (junção não muda o cadastro)', () => {
    const antes = JSON.stringify(JANTAR.plannedItems);
    refeicoes([estado('lanche', 'merged', { mergedIntoScheduleId: 'jantar' })]);
    expect(JSON.stringify(JANTAR.plannedItems)).toBe(antes);
  });
});

describe('mergedLabel', () => {
  it('"Jantar" + "Lanche" ⇒ "Jantar (com lanche)"', () => {
    expect(mergedLabel('Jantar', ['Lanche'])).toBe('Jantar (com lanche)');
  });

  it('sem nada juntado, o nome fica igual', () => {
    expect(mergedLabel('Jantar', [])).toBe('Jantar');
  });

  it('com duas juntadas, cita as duas', () => {
    const r = mergedLabel('Jantar', ['Lanche', 'Café da tarde']);
    expect(r.startsWith('Jantar (com ')).toBe(true);
    expect(r).toContain('lanche');
    expect(r).toContain('café da tarde');
  });
});

// ---------------------------------------------------------------------------
// upcomingMeal / nextMealAfter / mealTimeLabel
// ---------------------------------------------------------------------------

describe('upcomingMeal (janela de 15 min)', () => {
  it('a janela é de 15 minutos', () => {
    expect(MEAL_NOTIFICATION_WINDOW_MINUTES).toBe(15);
  });

  it('aceite: às 12:16, mostra o almoço das 12:30', () => {
    expect(upcomingMeal(refeicoes(), sp('12:16'))?.schedule.id).toBe('almoco');
  });

  it('aceite: às 12:14, nenhuma refeição', () => {
    expect(upcomingMeal(refeicoes(), sp('12:14'))).toBeUndefined();
  });

  it('exatamente 15 min antes (12:15) já mostra o almoço', () => {
    expect(upcomingMeal(refeicoes(), sp('12:15'))?.schedule.id).toBe('almoco');
  });

  it('no horário (12:30) ainda mostra o almoço', () => {
    expect(upcomingMeal(refeicoes(), sp('12:30'))?.schedule.id).toBe('almoco');
  });

  it('refeição já comida não aparece', () => {
    expect(upcomingMeal(refeicoes([estado('almoco', 'eaten')]), sp('12:20'))).toBeUndefined();
  });

  it('refeição juntada a outra não aparece', () => {
    expect(upcomingMeal(refeicoes([estado('lanche', 'merged', { mergedIntoScheduleId: 'jantar' })]), sp('15:50'))).toBeUndefined();
  });

  it('adiada para 13:00: às 12:20 não aparece, às 12:50 aparece', () => {
    const meals = refeicoes([estado('almoco', 'postponed', { postponedToUtc: sp('13:00') })]);
    expect(upcomingMeal(meals, sp('12:20'))).toBeUndefined();
    expect(upcomingMeal(meals, sp('12:50'))?.schedule.id).toBe('almoco');
  });

  it('"depois do treino" com o treino em andamento não aparece', () => {
    const meals = refeicoes([estado('almoco', 'postponed', { afterWorkoutSessionId: 'ws1' })], { ws1: undefined });
    expect(upcomingMeal(meals, sp('12:20'))).toBeUndefined();
  });

  it('duas na janela ⇒ a mais próxima', () => {
    const meals = effectiveMeals({
      schedules: [ALMOCO, LANCHE],
      occurrences: [ocorrencia(ALMOCO, '12:30'), ocorrencia(LANCHE, '12:40')],
      statuses: [],
      workoutEndsAtUtc: {},
    });
    expect(upcomingMeal(meals, sp('12:28'))?.schedule.id).toBe('almoco');
  });
});

describe('nextMealAfter', () => {
  it('a próxima depois do lanche é o jantar', () => {
    expect(nextMealAfter(refeicoes(), 'lanche')?.schedule.id).toBe('jantar');
  });

  it('a última do dia não tem próxima', () => {
    expect(nextMealAfter(refeicoes(), 'jantar')).toBeUndefined();
  });

  it('pula as que já foram comidas', () => {
    expect(nextMealAfter(refeicoes([estado('lanche', 'eaten')]), 'almoco')?.schedule.id).toBe('jantar');
  });

  it('horário desconhecido ⇒ undefined', () => {
    expect(nextMealAfter(refeicoes(), 'nao-existe')).toBeUndefined();
  });
});

describe('mealTimeLabel', () => {
  it('mostra o horário do plano em HH:MM ("Almoço às 12:30")', () => {
    expect(mealTimeLabel(de(refeicoes(), 'almoco'), SP)).toBe('12:30');
  });

  it('café às 07:30 mantém o zero à esquerda', () => {
    expect(mealTimeLabel(de(refeicoes(), 'cafe'), SP)).toBe('07:30');
  });
});
