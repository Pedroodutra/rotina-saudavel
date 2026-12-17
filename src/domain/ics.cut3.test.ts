import { describe, expect, it } from 'vitest';
import { buildIcs, GENERIC_REMINDER_TEXT, type IcsOptions, type IcsSource } from './ics';
import { DEFAULT_MEAL_REMINDERS_MINUTES } from './meal-schedule';
import type { RecurrencePlan, RecurrenceRule } from './types';

/**
 * T-317 (H22, D3-13): `.ics` com vários lembretes no mesmo evento.
 * `IcsSource.alarmsMinutesBefore` gera um VALARM por valor (padrão [15, 5, 0]:
 * almoço às 12:30 ⇒ 12:15, 12:25 e 12:30), todos ACTION:DISPLAY (sem som).
 * Sem o campo, o arquivo antigo fica idêntico (um VALARM com `alarmMinutesBefore`).
 */

const SP = 'America/Sao_Paulo';

function plano(id: string, rule: RecurrenceRule, extra: Partial<RecurrencePlan> = {}): RecurrencePlan {
  return { id, moduleType: 'meal', rule, anchorDate: '2026-12-17', timeZoneId: SP, enabled: true, ...extra };
}

function opcoes(extra: Partial<IcsOptions> = {}): IcsOptions {
  return { showDetails: false, alarmMinutesBefore: 10, generatedAtUtc: '2026-12-17T11:00:00.000Z', ...extra };
}

const ALMOCO = plano('almoco-1', { type: 'daily', times: ['12:30'] });

function comLembretes(plan: RecurrencePlan, minutos: readonly number[] = DEFAULT_MEAL_REMINDERS_MINUTES, title = 'Almoço'): IcsSource {
  return { plan, title, alarmsMinutesBefore: minutos };
}

function linhas(ics: string): string[] {
  return ics
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter((l) => l.length > 0);
}

function eventos(ics: string): string[][] {
  const out: string[][] = [];
  let atual: string[] | null = null;
  for (const l of linhas(ics)) {
    if (l === 'BEGIN:VEVENT') atual = [];
    else if (l === 'END:VEVENT') {
      if (atual) out.push(atual);
      atual = null;
    } else if (atual) atual.push(l);
  }
  return out;
}

/** Blocos VALARM de um VEVENT (cada um como lista de linhas). */
function alarmes(ev: readonly string[]): string[][] {
  const out: string[][] = [];
  let atual: string[] | null = null;
  for (const l of ev) {
    if (l === 'BEGIN:VALARM') atual = [];
    else if (l === 'END:VALARM') {
      if (atual) out.push(atual);
      atual = null;
    } else if (atual) atual.push(l);
  }
  return out;
}

function valor(bloco: readonly string[], nome: string): string | undefined {
  const l = bloco.find((x) => x.startsWith(`${nome}:`) || x.startsWith(`${nome};`));
  return l === undefined ? undefined : l.slice(l.indexOf(':') + 1);
}

/** TRIGGER relativo (-PT15M, PT0M) aplicado ao horário local do DTSTART ⇒ "HH:MM". */
function horarioDoAlarme(ev: readonly string[], alarme: readonly string[]): string {
  const inicio = valor(ev, 'DTSTART') ?? '';
  const hh = Number(inicio.slice(9, 11));
  const mm = Number(inicio.slice(11, 13));
  const gatilho = valor(alarme, 'TRIGGER') ?? '';
  const m = /^(-?)PT(\d+)M$/.exec(gatilho);
  if (!m) throw new Error(`TRIGGER inesperado: ${gatilho}`);
  const delta = (m[1] === '-' ? -1 : 1) * Number(m[2]);
  const total = hh * 60 + mm + delta;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

describe('buildIcs com alarmsMinutesBefore', () => {
  it('os lembretes padrão das refeições são 15, 5 e 0 minutos antes', () => {
    expect(DEFAULT_MEAL_REMINDERS_MINUTES).toEqual([15, 5, 0]);
  });

  it('gera 3 VALARM no mesmo VEVENT', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes()));
    expect(ev).toBeDefined();
    expect(alarmes(ev ?? [])).toHaveLength(3);
  });

  it('os gatilhos são -PT15M, -PT5M e PT0M', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes()));
    expect(alarmes(ev ?? []).map((a) => valor(a, 'TRIGGER')).sort()).toEqual(['-PT15M', '-PT5M', 'PT0M'].sort());
  });

  it('aceite H22: almoço às 12:30 ⇒ lembretes às 12:15, 12:25 e 12:30', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes()));
    const horarios = alarmes(ev ?? []).map((a) => horarioDoAlarme(ev ?? [], a));
    expect(horarios.sort()).toEqual(['12:15', '12:25', '12:30']);
  });

  it('todos os lembretes são silenciosos (ACTION:DISPLAY, nenhum AUDIO)', () => {
    const ics = buildIcs([comLembretes(ALMOCO)], opcoes());
    const [ev] = eventos(ics);
    for (const a of alarmes(ev ?? [])) expect(valor(a, 'ACTION')).toBe('DISPLAY');
    expect(ics).not.toContain('ACTION:AUDIO');
  });

  it('ignora alarmMinutesBefore das opções quando a fonte traz os seus lembretes', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes({ alarmMinutesBefore: 10 })));
    expect(alarmes(ev ?? []).map((a) => valor(a, 'TRIGGER'))).not.toContain('-PT10M');
  });

  it('lembretes ajustáveis: [10] ⇒ um único VALARM 10 min antes', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO, [10])], opcoes({ alarmMinutesBefore: 0 })));
    expect(alarmes(ev ?? []).map((a) => valor(a, 'TRIGGER'))).toEqual(['-PT10M']);
  });

  it('o texto dos lembretes segue showDetails: genérico por padrão', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes({ showDetails: false })));
    for (const a of alarmes(ev ?? [])) expect(valor(a, 'DESCRIPTION')).toBe(GENERIC_REMINDER_TEXT);
    expect(valor(ev ?? [], 'SUMMARY')).toBe(GENERIC_REMINDER_TEXT);
  });

  it('com showDetails, os lembretes mostram o nome da refeição', () => {
    const [ev] = eventos(buildIcs([comLembretes(ALMOCO)], opcoes({ showDetails: true })));
    for (const a of alarmes(ev ?? [])) expect(valor(a, 'DESCRIPTION')).toBe('Almoço');
    expect(valor(ev ?? [], 'SUMMARY')).toBe('Almoço');
  });

  it('continua um VEVENT por horário, com o mesmo UID de sempre', () => {
    const ev = eventos(buildIcs([comLembretes(ALMOCO)], opcoes()));
    expect(ev).toHaveLength(1);
    expect(valor(ev[0] ?? [], 'UID')).toBe('almoco-1-1230@rotina-saudavel');
  });

  it('dois horários no plano ⇒ dois eventos, cada um com os 3 lembretes', () => {
    const duas = plano('refeicoes-1', { type: 'daily', times: ['12:30', '19:30'] });
    const evs = eventos(buildIcs([comLembretes(duas)], opcoes()));
    expect(evs).toHaveLength(2);
    for (const ev of evs) expect(alarmes(ev)).toHaveLength(3);
  });

  it('em dias da semana (weekly_days) os 3 lembretes também vão', () => {
    const semana = plano('almoco-semana', { type: 'weekly_days', days: [1, 2, 3, 4, 5], times: ['12:30'] });
    const [ev] = eventos(buildIcs([comLembretes(semana)], opcoes()));
    expect(alarmes(ev ?? [])).toHaveLength(3);
  });

  it('misturado com um remédio sem o campo: o remédio continua com um VALARM só', () => {
    const remedio: IcsSource = { plan: { ...plano('med-1', { type: 'daily', times: ['08:00'] }), moduleType: 'medication' }, title: 'Remédio' };
    const evs = eventos(buildIcs([remedio, comLembretes(ALMOCO)], opcoes({ alarmMinutesBefore: 10 })));
    const med = evs.find((e) => valor(e, 'UID')?.startsWith('med-1-'));
    const almoco = evs.find((e) => valor(e, 'UID')?.startsWith('almoco-1-'));
    expect(alarmes(med ?? []).map((a) => valor(a, 'TRIGGER'))).toEqual(['-PT10M']);
    expect(alarmes(almoco ?? [])).toHaveLength(3);
  });
});

describe('buildIcs sem alarmsMinutesBefore: arquivo antigo idêntico', () => {
  const ESPERADO = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rotina Saudavel//PWA//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:almoco-1-1230@rotina-saudavel',
    'DTSTAMP:20261217T110000Z',
    'DTSTART;TZID=America/Sao_Paulo:20261217T123000',
    'RRULE:FREQ=DAILY',
    `SUMMARY:${GENERIC_REMINDER_TEXT}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT10M',
    `DESCRIPTION:${GENERIC_REMINDER_TEXT}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n';

  it('sem o campo, o .ics sai byte a byte como antes (um VALARM com alarmMinutesBefore)', () => {
    expect(buildIcs([{ plan: ALMOCO, title: 'Almoço' }], opcoes())).toBe(ESPERADO);
  });
});
