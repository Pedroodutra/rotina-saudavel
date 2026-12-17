import { describe, expect, it } from 'vitest';
import {
  applyNotificationAction,
  buildDayNotification,
  PRIVATE_NOTIFICATION_TITLE,
  type DayNotificationData,
  type DayNotificationState,
} from './day-notification';

/**
 * Revisão final do corte 3: com "esconder detalhes" ligado, `notification.data`
 * não guarda o total de água, a meta, a linha "Faltam" nem os rótulos/horários
 * locais das refeições; só o que o SW precisa para agir (fuso, dia, ml dos
 * botões, ids e `dueAtUtc`). `applyNotificationAction` continua
 * funcionando a partir desse `data` (o SW está em `src/pwa/sw-handlers.review-final.test.ts`).
 */

const SP = 'America/Sao_Paulo';
/** 11:55 em SP: almoço das 12:30 fora da janela de 15 min. */
const AGORA = '2026-12-17T14:55:00.000Z';
/** 12:20 em SP: almoço das 12:30 dentro da janela. */
const PERTO_DO_ALMOCO = '2026-12-17T15:20:00.000Z';

const ESTADO: DayNotificationState = {
  version: 1,
  localDate: '2026-12-17',
  timeZoneId: SP,
  waterTotalMl: 1250,
  waterGoalMl: 2000,
  amountsMl: [250, 500],
  meals: [
    {
      scheduleId: 'almoco',
      label: 'Almoço',
      time: '12:30',
      dueAtUtc: '2026-12-17T15:30:00.000Z',
    },
  ],
  pendingLine: 'Faltam: 750 ml de água',
  hideDetails: true,
  updatedAtUtc: '2026-12-17T14:00:00.000Z',
};

function semDetalhes(data: unknown): void {
  const json = JSON.stringify(data);
  expect(data).not.toHaveProperty('waterTotalMl');
  expect(data).not.toHaveProperty('waterGoalMl');
  expect(data).not.toHaveProperty('pendingLine');
  expect(json).not.toContain('Almoço');
  expect(json).not.toContain('12:30');
  expect(json).not.toContain('1250');
  expect(json).not.toContain('Faltam');
}

describe('notification.data com "esconder detalhes"', () => {
  it('não guarda total, meta, "Faltam" nem rótulos das refeições', () => {
    const { data } = buildDayNotification(ESTADO, AGORA);
    semDetalhes(data);
    expect(data).toMatchObject({
      version: 1,
      localDate: '2026-12-17',
      timeZoneId: SP,
      amountsMl: [250, 500],
      hideDetails: true,
      meals: [{ scheduleId: 'almoco', dueAtUtc: '2026-12-17T15:30:00.000Z' }],
    });
  });

  it('com os detalhes visíveis, `data` continua sendo o estado completo', () => {
    const s = { ...ESTADO, hideDetails: false };
    expect(buildDayNotification(s, AGORA).data).toEqual(s);
  });

  it('a partir do `data` reduzido, água e refeição continuam funcionando', () => {
    const data = buildDayNotification(ESTADO, AGORA).data;
    const depoisAgua = buildDayNotification(
      applyNotificationAction(data, { type: 'water', amountMl: 250 }, AGORA),
      AGORA,
    );
    expect(depoisAgua.title).toBe(PRIVATE_NOTIFICATION_TITLE);
    expect(depoisAgua.actions.map((a) => a.action)).toEqual(['water:250', 'water:500']);
    semDetalhes(depoisAgua.data);

    const perto = buildDayNotification(data, PERTO_DO_ALMOCO);
    expect(perto.actions.map((a) => a.action)).toEqual(['meal_eaten:almoco', 'meal_later:almoco']);
    const comido = buildDayNotification(
      applyNotificationAction(perto.data, { type: 'meal_eaten', scheduleId: 'almoco' }, PERTO_DO_ALMOCO),
      PERTO_DO_ALMOCO,
    );
    expect(comido.actions.map((a) => a.action)).toEqual(['water:250', 'water:500']);
    expect((comido.data as DayNotificationData).meals).toEqual([]);
  });
});
