import { describe, expect, it } from 'vitest';
import { buildIcs, type IcsOptions } from './ics';
import type { RecurrencePlan, RecurrenceRule, Weekday } from './types';

function plano(id: string, rule: RecurrenceRule, extra: Partial<RecurrencePlan> = {}): RecurrencePlan {
  return {
    id,
    moduleType: 'medication',
    rule,
    anchorDate: '2026-12-16',
    timeZoneId: 'America/Sao_Paulo',
    enabled: true,
    ...extra,
  };
}

const opcoes: IcsOptions = { showDetails: false, alarmMinutesBefore: 0, generatedAtUtc: '2026-12-16T11:00:00.000Z' };

function ics(p: RecurrencePlan): string {
  return buildIcs([{ plan: p, title: 'X' }], opcoes);
}

describe('buildIcs — revisão', () => {
  it('UNTIL em hora inexistente usa o primeiro minuto válido (Nova York, 2026-03-08 02:30)', () => {
    const saida = ics(
      plano('p1', { type: 'daily', times: ['02:30'] }, {
        anchorDate: '2026-03-01',
        endDate: '2026-03-08',
        timeZoneId: 'America/New_York',
      }),
    );
    expect(saida).toContain('RRULE:FREQ=DAILY;UNTIL=20260308T070000Z');
  });

  it('não emite evento se o primeiro dia permitido passa do endDate', () => {
    const saida = ics(
      plano('p1', { type: 'weekly_days', days: [1], times: ['08:00'] }, {
        anchorDate: '2026-12-01',
        endDate: '2026-12-02',
      }),
    );
    expect(saida).not.toContain('BEGIN:VEVENT');
  });

  it('pula regra inválida sem travar (dia 7)', () => {
    const saida = ics(plano('p1', { type: 'weekly_days', days: [7 as Weekday], times: ['08:00'] }));
    expect(saida).not.toContain('BEGIN:VEVENT');
  });

  it('pula plano com fuso desconhecido', () => {
    const saida = ics(plano('p1', { type: 'daily', times: ['08:00'] }, { timeZoneId: 'Marte/Olympus' }));
    expect(saida).not.toContain('BEGIN:VEVENT');
  });

  it('pula plano com id fora de [A-Za-z0-9_-]', () => {
    const saida = ics(plano('p1\r\nX-INJ:1', { type: 'daily', times: ['08:00'] }));
    expect(saida).not.toContain('BEGIN:VEVENT');
    expect(saida).not.toContain('X-INJ');
  });

  it('exporta normalmente plano válido junto com inválidos', () => {
    const saida = buildIcs(
      [
        { plan: plano('ruim id', { type: 'daily', times: ['08:00'] }), title: 'A' },
        { plan: plano('bom', { type: 'daily', times: ['08:00'] }), title: 'B' },
      ],
      opcoes,
    );
    expect(saida.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(saida).toContain('UID:bom-0800@rotina-saudavel');
  });
});
