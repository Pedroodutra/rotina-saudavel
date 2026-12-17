import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_AMOUNTS_ML, buildDayNotification } from '../../domain/day-notification';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import type { MealType } from '../../domain/nutrition';
import type { TrainingPlan } from '../../domain/training/types';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from '../../domain/types';
import { createDataLayer, type DataLayer } from '..';
import { ALL_DATA_TABLES, RotinaDB } from '../db';

/**
 * T-323 (H21/H22): `DaySummaryRepository.notificationState` monta, a partir do
 * banco, o estado que vai em `notification.data`. Só lê.
 * Contratos inferidos:
 * - `version: 1`, a data e o fuso do perfil, o total e a meta de água do dia.
 * - Preferências de `profile.dayNotification`; sem elas, botões +250/+500 e
 *   `hideDetails: true` (a spec liga "esconder detalhes" por padrão).
 * - `meals` = refeições pendentes do dia com horário conhecido, na ordem do horário,
 *   com `label` = rótulo exibido ("Jantar (com lanche)"), `time` = hora do plano e
 *   `dueAtUtc` = horário efetivo (adiada ⇒ o horário novo). Comidas, juntadas e
 *   "depois do treino" ainda em andamento ficam de fora.
 * - `pendingLine` = a linha "Faltam: …" do resumo do dia; `updatedAtUtc` = agora.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const DIA: LocalDate = '2026-12-17';

function sp(hhmm: LocalTime, dia = 17): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, dia, (h ?? 0) + 3, m ?? 0)).toISOString();
}

const AGORA = sp('12:16');

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-notificacao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
});

afterEach(async () => {
  await db.delete();
  await data.eventQueue.delete();
});

async function agua(totalMl: number, goalMl = 2_000): Promise<void> {
  await data.water.saveConfig(
    { start: '08:00', end: '22:00', intervalMinutes: 120 },
    { suggestedAmountMl: 250, quickAmountsMl: [250, 500], dailyGoalMl: goalMl },
    SP,
    '2026-12-01',
  );
  if (totalMl > 0) await data.water.addLog({ amountMl: totalMl, occurredAtUtc: sp('10:00'), timeZoneId: SP, source: 'manual' });
}

async function horario(label: string, mealType: MealType, hora: LocalTime): Promise<MealSchedule> {
  return data.mealSchedule.save(
    {
      mealType,
      label,
      plannedItems: [],
      remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
      rule: { type: 'daily', times: [hora] },
    },
    '2026-12-01T12:00:00.000Z',
  );
}

const PLANO: TrainingPlan = {
  id: 'plano-a',
  name: 'A',
  revision: 1,
  days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] }],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

async function fotografar(): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of ALL_DATA_TABLES) foto[t] = await db.table(t).toArray();
  return foto;
}

describe('notificationState: água e preferências', () => {
  it('versão, data, fuso e instante da montagem', async () => {
    await agua(1_250);
    expect(await data.daySummary.notificationState(DIA, AGORA)).toMatchObject({
      version: 1,
      localDate: DIA,
      timeZoneId: SP,
      updatedAtUtc: AGORA,
    });
  });

  it('total e meta de água do dia', async () => {
    await agua(1_250);
    expect(await data.daySummary.notificationState(DIA, AGORA)).toMatchObject({ waterTotalMl: 1_250, waterGoalMl: 2_000 });
  });

  it('sem preferências: botões +250/+500 e "esconder detalhes" ligado', async () => {
    await agua(1_250);
    expect(await data.daySummary.notificationState(DIA, AGORA)).toMatchObject({
      amountsMl: [...DEFAULT_NOTIFICATION_AMOUNTS_ML],
      hideDetails: true,
    });
  });

  it('usa os botões e a privacidade escolhidos pela pessoa', async () => {
    await agua(1_250);
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [200, 300], hideDetails: false } });
    expect(await data.daySummary.notificationState(DIA, AGORA)).toMatchObject({ amountsMl: [200, 300], hideDetails: false });
  });

  it('leva a linha "Faltam: …" do resumo do dia', async () => {
    await agua(1_250);
    expect((await data.daySummary.notificationState(DIA, AGORA)).pendingLine).toBe('Faltam: 750 ml de água');
  });

  it('não grava nada', async () => {
    await agua(1_250);
    await horario('Almoço', 'lunch', '12:30');
    const antes = await fotografar();
    await data.daySummary.notificationState(DIA, AGORA);
    expect(await fotografar()).toEqual(antes);
  });
});

describe('notificationState: refeições pendentes', () => {
  it('lista as refeições pendentes com rótulo, hora do plano e horário efetivo, na ordem do horário', async () => {
    await agua(0);
    const jantar = await horario('Jantar', 'dinner', '20:00');
    const almoco = await horario('Almoço', 'lunch', '12:30');
    expect((await data.daySummary.notificationState(DIA, AGORA)).meals).toEqual([
      { scheduleId: almoco.id, label: 'Almoço', time: '12:30', dueAtUtc: sp('12:30') },
      { scheduleId: jantar.id, label: 'Jantar', time: '20:00', dueAtUtc: sp('20:00') },
    ]);
  });

  it('refeição comida fica de fora', async () => {
    await agua(0);
    const almoco = await horario('Almoço', 'lunch', '12:30');
    await data.mealSchedule.markEaten(almoco.id, DIA, sp('12:10'));
    expect((await data.daySummary.notificationState(DIA, AGORA)).meals).toEqual([]);
  });

  it('refeição adiada leva o horário novo em `dueAtUtc`', async () => {
    await agua(0);
    const almoco = await horario('Almoço', 'lunch', '12:30');
    await data.mealSchedule.postpone(almoco.id, DIA, { minutes: 30 }, sp('12:20'));
    expect((await data.daySummary.notificationState(DIA, AGORA)).meals).toEqual([
      { scheduleId: almoco.id, label: 'Almoço', time: '12:30', dueAtUtc: sp('13:00') },
    ]);
  });

  it('refeição juntada sai, e a que recebeu leva o rótulo "Jantar (com lanche)"', async () => {
    await agua(0);
    const lanche = await horario('Lanche', 'snack', '16:00');
    const jantar = await horario('Jantar', 'dinner', '20:00');
    await data.mealSchedule.mergeIntoNext(lanche.id, DIA, sp('12:00'));
    expect((await data.daySummary.notificationState(DIA, AGORA)).meals).toEqual([
      { scheduleId: jantar.id, label: 'Jantar (com lanche)', time: '20:00', dueAtUtc: sp('20:00') },
    ]);
  });

  it('"depois do treino" com o treino em andamento fica de fora (ainda sem horário)', async () => {
    await agua(0);
    await data.training.ensureCatalog();
    await data.training.savePlan(PLANO);
    const occ = await data.training.nextOccurrence(DIA);
    if (!occ) throw new Error('sem ocorrência');
    const sessao = await data.training.startSession(occ, sp('12:00'));
    const almoco = await horario('Almoço', 'lunch', '12:30');
    await data.mealSchedule.postpone(almoco.id, DIA, { afterWorkoutSessionId: sessao.id }, sp('12:20'));
    expect((await data.daySummary.notificationState(DIA, AGORA)).meals).toEqual([]);
  });

  it('aceite H22: às 12:16, o estado montado do banco gera "Almoço às 12:30"', async () => {
    await agua(1_250);
    await horario('Almoço', 'lunch', '12:30');
    const estado = await data.daySummary.notificationState(DIA, AGORA);
    expect(buildDayNotification({ ...estado, hideDetails: false }, AGORA).title).toBe('Almoço às 12:30');
  });

  it('data inválida ⇒ rejeita', async () => {
    const erro = await data.daySummary.notificationState('17/12/2026', AGORA).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).not.toMatch(/não implementado/);
  });
});
