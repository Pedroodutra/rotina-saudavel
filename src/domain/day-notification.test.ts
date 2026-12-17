import { describe, expect, it } from 'vitest';
import {
  DAY_NOTIFICATION_TAG,
  PRIVATE_NOTIFICATION_TITLE,
  applyNotificationAction,
  buildDayNotification,
  decodeAction,
  encodeAction,
  type DayNotificationState,
  type NotificationAction,
  type NotificationMeal,
} from './day-notification';
import type { IsoUtc, LocalTime } from './types';

/**
 * T-323 (H21/H22): conteúdo da notificação do dia, montado por uma função pura
 * usada pela página e pelo service worker.
 * Contratos inferidos (além do que o andaime documenta):
 * - Água: título "Água hoje: 1.250 de 2.000 ml" (sem meta: "Água hoje: 1.250 ml"),
 *   números no formato pt-BR; botões `water:<ml>` com o título "+250 ml".
 * - Refeição pendente a até 15 min (inclusive) do `dueAtUtc`: título "Almoço às 12:30",
 *   botões `meal_eaten:<id>` "Já comi" e `meal_later:<id>` "Mais tarde". O horário
 *   exibido é o do `dueAtUtc` (refeição adiada mostra o horário novo, sugestão da
 *   Sentinela), no fuso do estado.
 * - O corpo traz "atualizado às HH:MM" (fuso do estado) e, no modo água, a linha
 *   "Faltam: …" quando existe. Nos testes, `updatedAtUtc` = `nowUtc`.
 * - `hideDetails`: título "Rotina", corpo sem quantidades, sem nome de refeição e sem
 *   a linha "Faltam"; os botões continuam.
 * - `applyNotificationAction` não muda o estado recebido; grava `updatedAtUtc = nowUtc`.
 *   Na virada do dia (data local no fuso do estado ≠ `localDate`), a água recomeça
 *   do zero e o 1º toque já conta no dia novo; as refeições e a linha "Faltam" do
 *   dia anterior saem. "Já comi" e "Mais tarde" tiram a refeição da lista.
 */

const SP = 'America/Sao_Paulo';
const DIA = '2026-12-17';

/** Hora local de São Paulo (UTC−3) no dia 17/12/2026 (ou outro dia de dezembro) → UTC. */
function sp(hhmm: LocalTime, dia = 17): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, dia, (h ?? 0) + 3, m ?? 0)).toISOString();
}

const ALMOCO: NotificationMeal = { scheduleId: 'almoco', label: 'Almoço', time: '12:30', dueAtUtc: sp('12:30') };
const JANTAR: NotificationMeal = { scheduleId: 'jantar', label: 'Jantar', time: '20:00', dueAtUtc: sp('20:00') };

function estado(extra: Partial<DayNotificationState> = {}, agora: IsoUtc = sp('11:50')): DayNotificationState {
  return {
    version: 1,
    localDate: DIA,
    timeZoneId: SP,
    waterTotalMl: 1_250,
    waterGoalMl: 2_000,
    amountsMl: [250, 500],
    meals: [ALMOCO, JANTAR],
    pendingLine: 'Faltam: 750 ml de água · jantar · treino A',
    hideDetails: false,
    updatedAtUtc: agora,
    ...extra,
  };
}

function montar(extra: Partial<DayNotificationState>, agora: IsoUtc, sem: Array<'waterGoalMl' | 'pendingLine'> = []) {
  const s = estado({ ...extra, updatedAtUtc: agora }, agora);
  if (sem.includes('waterGoalMl')) delete s.waterGoalMl;
  if (sem.includes('pendingLine')) delete s.pendingLine;
  return buildDayNotification(s, agora);
}

function acoes(c: { actions: Array<{ action: string; title: string }> }): Array<{ action: string; title: string }> {
  return c.actions.map(({ action, title }) => ({ action, title }));
}

/** Lança por uma regra de verdade, não pelo stub do andaime ("não implementado"). */
function lancaPelaRegra(fn: () => unknown): void {
  let erro: unknown;
  try {
    fn();
  } catch (e) {
    erro = e;
  }
  expect(erro, 'deveria lançar').toBeInstanceOf(Error);
  expect((erro as Error).message).not.toMatch(/não implementado/);
}

describe('buildDayNotification: água fora das janelas de refeição', () => {
  it('título com o total e a meta: "Água hoje: 1.250 de 2.000 ml"', () => {
    expect(montar({}, sp('11:50')).title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('sem meta, o título só traz o total', () => {
    expect(montar({}, sp('11:50'), ['waterGoalMl']).title).toBe('Água hoje: 1.250 ml');
  });

  it('dois botões de quantidade, na ordem escolhida', () => {
    expect(acoes(montar({}, sp('11:50')))).toEqual([
      { action: 'water:250', title: '+250 ml' },
      { action: 'water:500', title: '+500 ml' },
    ]);
  });

  it('os botões seguem as quantidades do estado (+200 e +1.000 ml)', () => {
    expect(acoes(montar({ amountsMl: [200, 1_000] }, sp('11:50')))).toEqual([
      { action: 'water:200', title: '+200 ml' },
      { action: 'water:1000', title: '+1.000 ml' },
    ]);
  });

  it('o corpo traz a linha "Faltam: …" do resumo do dia', () => {
    expect(montar({}, sp('11:50')).body).toContain('Faltam: 750 ml de água · jantar · treino A');
  });

  it('o corpo traz "atualizado às 11:50" no fuso do estado', () => {
    expect(montar({}, sp('11:50')).body).toContain('atualizado às 11:50');
  });

  it('sem linha "Faltam", o corpo continua com "atualizado às"', () => {
    const c = montar({}, sp('11:50'), ['pendingLine']);
    expect(c.body).not.toContain('Faltam');
    expect(c.body).toContain('atualizado às 11:50');
  });

  it('usa a tag fixa, é silenciosa e leva o estado em `data`', () => {
    const s = estado();
    const c = buildDayNotification(s, sp('11:50'));
    expect(c.tag).toBe(DAY_NOTIFICATION_TAG);
    expect(c.silent).toBe(true);
    expect(c.data).toEqual(s);
  });

  it('sem vibração e sem repetir (nada de `vibrate` nem `renotify`)', () => {
    const c = montar({}, sp('11:50')) as unknown as Record<string, unknown>;
    expect(c.vibrate).toBeUndefined();
    expect(c.renotify).toBeFalsy();
  });
});

describe('buildDayNotification: refeição a até 15 min', () => {
  it('aceite H22: às 12:16 com almoço às 12:30, mostra "Almoço às 12:30"', () => {
    expect(montar({}, sp('12:16')).title).toBe('Almoço às 12:30');
  });

  it('aceite H22: os botões passam a ser "Já comi" e "Mais tarde" daquela refeição', () => {
    expect(acoes(montar({}, sp('12:16')))).toEqual([
      { action: 'meal_eaten:almoco', title: 'Já comi' },
      { action: 'meal_later:almoco', title: 'Mais tarde' },
    ]);
  });

  it('exatamente 15 min antes já troca para a refeição', () => {
    expect(montar({}, sp('12:15')).title).toBe('Almoço às 12:30');
  });

  it('16 min antes ainda mostra a água', () => {
    expect(montar({}, sp('12:14')).title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('depois do horário (refeição passou sem resposta) volta para a água', () => {
    expect(montar({}, sp('12:31')).title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('o corpo da refeição traz "atualizado às 12:16"', () => {
    expect(montar({}, sp('12:16')).body).toContain('atualizado às 12:16');
  });

  it('duas refeições na janela: mostra a mais próxima', () => {
    const lanche: NotificationMeal = { scheduleId: 'lanche', label: 'Lanche', time: '12:20', dueAtUtc: sp('12:20') };
    expect(montar({ meals: [ALMOCO, lanche] }, sp('12:10')).title).toBe('Lanche às 12:20');
  });

  it('refeição adiada mostra o horário novo (`dueAtUtc`), não o do plano', () => {
    const adiado: NotificationMeal = { ...ALMOCO, dueAtUtc: sp('13:00') };
    expect(montar({ meals: [adiado] }, sp('12:50')).title).toBe('Almoço às 13:00');
  });

  it('refeição adiada não entra na janela pelo horário do plano', () => {
    const adiado: NotificationMeal = { ...ALMOCO, dueAtUtc: sp('13:00') };
    expect(montar({ meals: [adiado] }, sp('12:16')).title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('usa o rótulo da refeição ("Jantar (com lanche)")', () => {
    const junto: NotificationMeal = { ...JANTAR, label: 'Jantar (com lanche)' };
    expect(montar({ meals: [junto] }, sp('19:50')).title).toBe('Jantar (com lanche) às 20:00');
  });
});

describe('buildDayNotification: esconder detalhes na tela bloqueada', () => {
  it('água: o título vira só "Rotina"', () => {
    expect(montar({ hideDetails: true }, sp('11:50')).title).toBe(PRIVATE_NOTIFICATION_TITLE);
  });

  it('água: o corpo não traz quantidades nem a linha "Faltam"', () => {
    const { body } = montar({ hideDetails: true }, sp('11:50'));
    expect(body).not.toMatch(/1\.250|2\.000|Faltam/);
  });

  it('água: os botões de quantidade continuam', () => {
    expect(acoes(montar({ hideDetails: true }, sp('11:50'))).map((a) => a.title)).toEqual(['+250 ml', '+500 ml']);
  });

  it('refeição: o título vira só "Rotina"', () => {
    expect(montar({ hideDetails: true }, sp('12:16')).title).toBe(PRIVATE_NOTIFICATION_TITLE);
  });

  it('refeição: o corpo não traz o nome nem o horário da refeição', () => {
    const { body } = montar({ hideDetails: true }, sp('12:16'));
    expect(body).not.toMatch(/Almoço|12:30/);
  });

  it('refeição: "Já comi" e "Mais tarde" continuam', () => {
    expect(acoes(montar({ hideDetails: true }, sp('12:16'))).map((a) => a.title)).toEqual(['Já comi', 'Mais tarde']);
  });
});

describe('encodeAction / decodeAction', () => {
  it('água vira "water:250"', () => {
    expect(encodeAction({ type: 'water', amountMl: 250 })).toBe('water:250');
  });

  it('"Já comi" vira "meal_eaten:<id>"', () => {
    expect(encodeAction({ type: 'meal_eaten', scheduleId: 'almoco' })).toBe('meal_eaten:almoco');
  });

  it('"Mais tarde" vira "meal_later:<id>"', () => {
    expect(encodeAction({ type: 'meal_later', scheduleId: 'almoco' })).toBe('meal_later:almoco');
  });

  it.each<NotificationAction>([
    { type: 'water', amountMl: 500 },
    { type: 'meal_eaten', scheduleId: '6f1c2b1e-0d7a-4c3e-9a55-1b2c3d4e5f60' },
    { type: 'meal_later', scheduleId: 'jantar' },
  ])('ida e volta: %o', (acao) => {
    expect(decodeAction(encodeAction(acao))).toEqual(acao);
  });

  it.each(['', 'water', 'water:', 'water:abc', 'water:0', 'water:-250', 'water:2.5', 'meal_eaten:', 'meal_later:', 'foo:250', 'abrir'])(
    'texto inválido "%s" ⇒ undefined',
    (raw) => {
      expect(decodeAction(raw)).toBeUndefined();
    },
  );
});

describe('applyNotificationAction', () => {
  it('aceite H21: 1.250 ml + "+250 ml" ⇒ 1.500 ml', () => {
    expect(applyNotificationAction(estado(), { type: 'water', amountMl: 250 }, sp('11:55')).waterTotalMl).toBe(1_500);
  });

  it('aceite H21: a notificação montada depois do toque mostra 1.500', () => {
    const depois = applyNotificationAction(estado(), { type: 'water', amountMl: 250 }, sp('11:55'));
    expect(buildDayNotification(depois, sp('11:55')).title).toBe('Água hoje: 1.500 de 2.000 ml');
  });

  it('grava o instante do toque em `updatedAtUtc`', () => {
    expect(applyNotificationAction(estado(), { type: 'water', amountMl: 250 }, sp('11:55')).updatedAtUtc).toBe(sp('11:55'));
  });

  it('não muda o estado recebido', () => {
    const s = estado();
    const copia = structuredClone(s);
    applyNotificationAction(s, { type: 'water', amountMl: 250 }, sp('11:55'));
    applyNotificationAction(s, { type: 'meal_eaten', scheduleId: 'almoco' }, sp('12:20'));
    expect(s).toEqual(copia);
  });

  it('virada do dia: a água recomeça e o 1º toque já conta no dia novo', () => {
    const ontem = estado({ localDate: '2026-12-16', waterTotalMl: 1_900 });
    const novo = applyNotificationAction(ontem, { type: 'water', amountMl: 250 }, sp('07:00'));
    expect(novo).toMatchObject({ localDate: DIA, waterTotalMl: 250 });
  });

  it('virada do dia: refeições e "Faltam" do dia anterior saem', () => {
    const ontem = estado({ localDate: '2026-12-16' });
    const novo = applyNotificationAction(ontem, { type: 'water', amountMl: 250 }, sp('07:00'));
    expect(novo.meals).toEqual([]);
    expect(novo.pendingLine).toBeUndefined();
  });

  it('a virada é no fuso do estado: 23:30 em São Paulo (02:30 UTC do dia seguinte) ainda é o mesmo dia', () => {
    const s = estado({ waterTotalMl: 1_250 });
    const novo = applyNotificationAction(s, { type: 'water', amountMl: 250 }, sp('23:30'));
    expect(novo).toMatchObject({ localDate: DIA, waterTotalMl: 1_500 });
  });

  it('"Já comi" tira a refeição da lista e não mexe na água', () => {
    const novo = applyNotificationAction(estado(), { type: 'meal_eaten', scheduleId: 'almoco' }, sp('12:20'));
    expect(novo.meals.map((m) => m.scheduleId)).toEqual(['jantar']);
    expect(novo.waterTotalMl).toBe(1_250);
  });

  it('"Mais tarde" tira a refeição da lista (a página regrava com o horário novo)', () => {
    const novo = applyNotificationAction(estado(), { type: 'meal_later', scheduleId: 'almoco' }, sp('12:20'));
    expect(novo.meals.map((m) => m.scheduleId)).toEqual(['jantar']);
  });

  it('depois de "Já comi", a notificação volta para a água', () => {
    const novo = applyNotificationAction(estado(), { type: 'meal_eaten', scheduleId: 'almoco' }, sp('12:20'));
    expect(buildDayNotification(novo, sp('12:20')).title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('refeição que não está na lista: as refeições ficam iguais', () => {
    const novo = applyNotificationAction(estado(), { type: 'meal_eaten', scheduleId: 'nao-existe' }, sp('12:20'));
    expect(novo.meals).toEqual([ALMOCO, JANTAR]);
  });

  it('quantidade de água inválida (0 ml) ⇒ lança', () => {
    lancaPelaRegra(() => applyNotificationAction(estado(), { type: 'water', amountMl: 0 }, sp('11:55')));
  });
});
