import { describe, expect, it } from 'vitest';
import type { TimeZoneId } from './types';
import {
  dailyWaterTotal,
  validateWaterSettings,
  validateWaterWindow,
  waterWindowTimes,
  type WaterLog,
  type WaterSettings,
  type WaterWindow,
} from './water';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';

function janela(start: string, end: string, intervalMinutes: number): WaterWindow {
  return { start, end, intervalMinutes };
}

let seq = 0;
function registro(occurredAtUtc: string, amountMl: number, extra: Partial<WaterLog> = {}): WaterLog {
  seq += 1;
  return {
    id: `log-${seq}`,
    amountMl,
    occurredAtUtc,
    timeZoneId: SAO_PAULO,
    source: 'manual',
    ...extra,
  };
}

function ajustes(extra: Partial<WaterSettings> = {}): WaterSettings {
  return {
    recurrencePlanId: 'plano-agua',
    suggestedAmountMl: 250,
    quickAmountsMl: [150, 250, 500],
    ...extra,
  };
}

describe('waterWindowTimes', () => {
  it('gera 15 horários de 08:00 a 22:00 a cada 60 min, incluindo início e fim', () => {
    const horarios = waterWindowTimes(janela('08:00', '22:00', 60));
    expect(horarios).toHaveLength(15);
    expect(horarios[0]).toBe('08:00');
    expect(horarios[14]).toBe('22:00');
    expect(horarios).toEqual([
      '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00',
      '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00',
    ]);
  });

  it('não acrescenta 22:10 quando o fim não coincide com um passo (08:00–22:10 / 60 min)', () => {
    const horarios = waterWindowTimes(janela('08:00', '22:10', 60));
    expect(horarios).toHaveLength(15);
    expect(horarios).not.toContain('22:10');
    expect(horarios[horarios.length - 1]).toBe('22:00');
  });

  it.each([
    ['08:00', '22:00', 60],
    ['08:00', '22:10', 60],
    ['07:30', '21:45', 45],
    ['06:15', '23:59', 15],
    ['09:00', '17:00', 90],
    ['00:00', '23:59', 120],
  ])('quantidade segue floor((fim − início) / intervalo) + 1 para %s–%s a cada %i min', (start, end, intervalo) => {
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const esperado = Math.floor((toMin(end) - toMin(start)) / intervalo) + 1;
    expect(waterWindowTimes(janela(start, end, intervalo))).toHaveLength(esperado);
  });

  it('formata horários com dois dígitos e minutos fora da hora cheia (07:30–09:00 / 45 min)', () => {
    expect(waterWindowTimes(janela('07:30', '09:00', 45))).toEqual(['07:30', '08:15', '09:00']);
  });

  it('devolve um único horário quando início e fim são iguais', () => {
    expect(waterWindowTimes(janela('10:00', '10:00', 60))).toEqual(['10:00']);
  });

  it('devolve só o início quando o intervalo é maior que a janela', () => {
    expect(waterWindowTimes(janela('10:00', '10:30', 60))).toEqual(['10:00']);
  });

  it('devolve horários em ordem crescente e sem repetição', () => {
    const horarios = waterWindowTimes(janela('06:00', '23:00', 15));
    expect([...horarios].sort()).toEqual(horarios);
    expect(new Set(horarios).size).toBe(horarios.length);
  });
});

describe('validateWaterWindow', () => {
  it('aceita a janela padrão 08:00–22:00 a cada 60 min', () => {
    expect(validateWaterWindow(janela('08:00', '22:00', 60))).toEqual({ ok: true });
  });

  it('aceita o intervalo mínimo de 15 min', () => {
    expect(validateWaterWindow(janela('08:00', '22:00', 15))).toEqual({ ok: true });
  });

  it('rejeita intervalo de 14 min (abaixo do mínimo de 15)', () => {
    const r = validateWaterWindow(janela('08:00', '22:00', 14));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });

  it.each([0, -30])('rejeita intervalo %i', (intervalo) => {
    expect(validateWaterWindow(janela('08:00', '22:00', intervalo)).ok).toBe(false);
  });

  it('rejeita janela que cruza a meia-noite (início depois do fim)', () => {
    const r = validateWaterWindow(janela('22:00', '06:00', 60));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });

  it('aceita janela com início igual ao fim', () => {
    expect(validateWaterWindow(janela('10:00', '10:00', 60))).toEqual({ ok: true });
  });

  it.each(['24:00', '25:00', '08:60', '8:00', 'ab:cd', ''])('rejeita hora de início inválida "%s"', (start) => {
    expect(validateWaterWindow(janela(start, '22:00', 60)).ok).toBe(false);
  });

  it.each(['24:00', '22:75', '2200', ''])('rejeita hora de fim inválida "%s"', (end) => {
    expect(validateWaterWindow(janela('08:00', end, 60)).ok).toBe(false);
  });

  it('não lança exceção para entrada inválida, devolve erros', () => {
    expect(() => validateWaterWindow(janela('xx', 'yy', 1))).not.toThrow();
    const r = validateWaterWindow(janela('xx', 'yy', 1));
    expect(r.ok).toBe(false);
  });
});

describe('dailyWaterTotal', () => {
  // America/Sao_Paulo está em UTC−3 em dezembro de 2026 (sem horário de verão).
  it('soma os registros feitos no dia local pedido', () => {
    const logs = [
      registro('2026-12-16T11:00:00.000Z', 250), // 08:00 local
      registro('2026-12-16T15:30:00.000Z', 500), // 12:30 local
      registro('2026-12-16T22:00:00.000Z', 150), // 19:00 local
    ];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(900);
  });

  it('devolve 0 quando não há registros', () => {
    expect(dailyWaterTotal([], '2026-12-16', SAO_PAULO)).toBe(0);
  });

  it('ignora registros de outros dias', () => {
    const logs = [
      registro('2026-12-15T15:00:00.000Z', 300),
      registro('2026-12-16T15:00:00.000Z', 200),
      registro('2026-12-17T15:00:00.000Z', 400),
    ];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(200);
  });

  it('usa o dia local e não o dia UTC para decidir a que dia o registro pertence', () => {
    // 2026-12-17T01:30Z = 2026-12-16 22:30 em São Paulo.
    const tardeDaNoite = registro('2026-12-17T01:30:00.000Z', 250);
    // 2026-12-16T02:30Z = 2026-12-15 23:30 em São Paulo.
    const diaAnterior = registro('2026-12-16T02:30:00.000Z', 400);
    const logs = [tardeDaNoite, diaAnterior];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(250);
    expect(dailyWaterTotal(logs, '2026-12-15', SAO_PAULO)).toBe(400);
  });

  it('inclui registros nos limites do dia local (00:00 e 23:59)', () => {
    const logs = [
      registro('2026-12-16T03:00:00.000Z', 100), // 00:00 local
      registro('2026-12-17T02:59:59.000Z', 200), // 23:59:59 local
      registro('2026-12-17T03:00:00.000Z', 999), // 00:00 do dia seguinte
    ];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(300);
  });

  it('conta registros de todas as origens (manual, registro rápido e lembrete)', () => {
    const logs = [
      registro('2026-12-16T11:00:00.000Z', 250, { source: 'manual' }),
      registro('2026-12-16T12:00:00.000Z', 150, { source: 'quick_add' }),
      registro('2026-12-16T13:00:00.000Z', 500, { source: 'reminder', occurrenceKey: 'water:2026-12-16T10:00' }),
    ];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(900);
  });

  it('lembrete ignorado não conta: sem registro, o total não muda', () => {
    // Três lembretes no dia, só um foi respondido com registro.
    const logs = [
      registro('2026-12-16T11:00:00.000Z', 250, { source: 'reminder', occurrenceKey: 'water:2026-12-16T08:00' }),
    ];
    expect(dailyWaterTotal(logs, '2026-12-16', SAO_PAULO)).toBe(250);
  });

  it('não altera a lista de registros recebida', () => {
    const logs = [registro('2026-12-16T11:00:00.000Z', 250), registro('2026-12-15T11:00:00.000Z', 100)];
    const copia = structuredClone(logs);
    dailyWaterTotal(logs, '2026-12-16', SAO_PAULO);
    expect(logs).toEqual(copia);
  });
});

describe('validateWaterSettings', () => {
  it('aceita ajustes válidos sem meta pessoal', () => {
    expect(validateWaterSettings(ajustes())).toEqual({ ok: true });
  });

  it('aceita meta pessoal positiva e inteira', () => {
    expect(validateWaterSettings(ajustes({ dailyGoalMl: 2000 }))).toEqual({ ok: true });
  });

  it.each([0, -250, 250.5, Number.NaN])('rejeita quantidade sugerida %s', (valor) => {
    const r = validateWaterSettings(ajustes({ suggestedAmountMl: valor }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });

  it.each([0, -1000, 1999.9])('rejeita meta pessoal %s', (valor) => {
    expect(validateWaterSettings(ajustes({ dailyGoalMl: valor })).ok).toBe(false);
  });

  it.each([
    [[0, 250]],
    [[150, -250]],
    [[150, 250.5]],
  ])('rejeita botões rápidos com valor inválido %j', (valores) => {
    expect(validateWaterSettings(ajustes({ quickAmountsMl: valores })).ok).toBe(false);
  });

  it('reporta todos os erros ao mesmo tempo', () => {
    const r = validateWaterSettings(ajustes({ suggestedAmountMl: 0, dailyGoalMl: -1, quickAmountsMl: [0] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });
});
