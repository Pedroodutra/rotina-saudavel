import { describe, expect, it } from 'vitest';
import { lastDays, weekDates, weekStart } from './week';

describe('weekStart: semana de segunda a domingo', () => {
  it('quarta-feira volta para a segunda da mesma semana', () => {
    expect(weekStart('2026-12-16')).toBe('2026-12-14');
  });

  it('segunda-feira é o próprio início', () => {
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
  });

  it('domingo pertence à semana que começou na segunda anterior', () => {
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });

  it('atravessa a virada do ano', () => {
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });

  it('atravessa o 29 de fevereiro de ano bissexto', () => {
    expect(weekStart('2024-03-03')).toBe('2024-02-26');
  });
});

describe('weekDates', () => {
  it('devolve os 7 dias de segunda a domingo', () => {
    expect(weekDates('2026-12-16')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
  });

  it('semana que cruza o ano termina no domingo seguinte', () => {
    expect(weekDates('2026-12-31').at(-1)).toBe('2027-01-03');
  });
});

describe('lastDays', () => {
  it('devolve os N dias que terminam na data, do mais antigo ao mais novo', () => {
    expect(lastDays('2026-12-16', 3)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
  });

  it('7 dias atravessando a virada do mês', () => {
    expect(lastDays('2027-01-03', 7)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });
});
