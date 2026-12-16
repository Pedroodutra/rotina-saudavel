import { describe, expect, it } from 'vitest';
import {
  buildIcs,
  GENERIC_REMINDER_TEXT,
  scheduleFingerprint,
  type IcsOptions,
  type IcsSource,
} from './ics';
import type { RecurrencePlan, RecurrenceRule } from './types';

const SAO_PAULO = 'America/Sao_Paulo';

function plano(id: string, rule: RecurrenceRule, extra: Partial<RecurrencePlan> = {}): RecurrencePlan {
  return {
    id,
    moduleType: 'medication',
    rule,
    anchorDate: '2026-12-16',
    timeZoneId: SAO_PAULO,
    enabled: true,
    ...extra,
  };
}

function fonte(p: RecurrencePlan, title = 'Losartana 50 mg'): IcsSource {
  return { plan: p, title };
}

function opcoes(extra: Partial<IcsOptions> = {}): IcsOptions {
  return {
    showDetails: false,
    alarmMinutesBefore: 0,
    generatedAtUtc: '2026-12-16T11:00:00.000Z',
    ...extra,
  };
}

/** Desfaz a dobra (CRLF + espaço/tab) e separa as linhas lógicas. */
function linhas(ics: string): string[] {
  return ics
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter((l) => l.length > 0);
}

/** Separa os blocos VEVENT (cada um como lista de linhas lógicas). */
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

function propriedade(ev: readonly string[] | undefined, nome: string): string | undefined {
  return ev?.find((l) => l.startsWith(`${nome}:`) || l.startsWith(`${nome};`));
}

function valor(ev: readonly string[] | undefined, nome: string): string | undefined {
  const l = propriedade(ev, nome);
  return l === undefined ? undefined : l.slice(l.indexOf(':') + 1);
}

const diario = plano('med-1', { type: 'daily', times: ['08:00'] });

describe('buildIcs — estrutura RFC 5545', () => {
  it('usa CRLF em todas as quebras de linha, sem LF isolado', () => {
    const ics = buildIcs([fonte(diario)], opcoes());
    expect(ics).toContain('\r\n');
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('termina com CRLF após END:VCALENDAR', () => {
    const ics = buildIcs([fonte(diario)], opcoes());
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('abre com BEGIN:VCALENDAR e declara VERSION:2.0 e PRODID', () => {
    const l = linhas(buildIcs([fonte(diario)], opcoes()));
    expect(l[0]).toBe('BEGIN:VCALENDAR');
    expect(l[l.length - 1]).toBe('END:VCALENDAR');
    expect(l).toContain('VERSION:2.0');
    expect(l.some((x) => /^PRODID:.+/.test(x))).toBe(true);
  });

  it('gera calendário válido e sem VEVENT quando não há fontes', () => {
    const ics = buildIcs([], opcoes());
    const l = linhas(ics);
    expect(l[0]).toBe('BEGIN:VCALENDAR');
    expect(l).toContain('VERSION:2.0');
    expect(eventos(ics)).toHaveLength(0);
  });

  it('inclui DTSTAMP em UTC a partir de generatedAtUtc', () => {
    const [ev] = eventos(buildIcs([fonte(diario)], opcoes()));
    expect(valor(ev, 'DTSTAMP')).toBe('20261216T110000Z');
  });
});

describe('buildIcs — dobra de linhas em 75 octetos', () => {
  const tituloLongo =
    'Medicação com instrução: tomar após o café da manhã, em jejum não; ' +
    'ação contínua — atenção à pressão arterial, não dobrar a dose esquecida ção ção ção ção';

  it('nenhuma linha física passa de 75 octetos UTF-8 (sem contar o CRLF)', () => {
    const ics = buildIcs([fonte(diario, tituloLongo)], opcoes({ showDetails: true }));
    for (const fisica of ics.split('\r\n')) {
      expect(Buffer.byteLength(fisica, 'utf8')).toBeLessThanOrEqual(75);
    }
  });

  it('conta bytes e não caracteres: linha só com acentos é dobrada antes de 75 caracteres', () => {
    const acentos = 'ç'.repeat(70); // 70 caracteres, 140 octetos
    const ics = buildIcs([fonte(diario, acentos)], opcoes({ showDetails: true }));
    const fisicas = ics.split('\r\n');
    const inicioSummary = fisicas.findIndex((f) => f.startsWith('SUMMARY'));
    expect(inicioSummary).toBeGreaterThanOrEqual(0);
    expect(fisicas[inicioSummary + 1]?.startsWith(' ')).toBe(true);
    for (const f of fisicas) expect(Buffer.byteLength(f, 'utf8')).toBeLessThanOrEqual(75);
  });

  it('não corta um caractere multibyte ao meio na dobra', () => {
    const ics = buildIcs([fonte(diario, tituloLongo + 'ãéíõú'.repeat(20))], opcoes({ showDetails: true }));
    for (const f of ics.split('\r\n')) {
      expect(f).not.toContain('\uFFFD');
      expect(Buffer.from(f, 'utf8').toString('utf8')).toBe(f);
      // nenhum surrogate isolado (caractere partido)
      expect(f).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
  });

  it('não corta emoji (4 octetos, par de surrogates) ao meio', () => {
    const ics = buildIcs([fonte(diario, '💊'.repeat(40))], opcoes({ showDetails: true }));
    for (const f of ics.split('\r\n')) {
      expect(Buffer.byteLength(f, 'utf8')).toBeLessThanOrEqual(75);
      expect(f).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
    const [ev] = eventos(ics);
    expect(valor(ev, 'SUMMARY')).toBe('💊'.repeat(40));
  });

  it('linhas de continuação começam com um espaço e o desdobramento reconstrói o texto', () => {
    const ics = buildIcs([fonte(diario, tituloLongo)], opcoes({ showDetails: true }));
    const fisicas = ics.split('\r\n');
    expect(fisicas.some((f) => f.startsWith(' '))).toBe(true);
    const [ev] = eventos(ics);
    expect(valor(ev, 'SUMMARY')).toBe(tituloLongo.replace(/[,;]/g, (c) => `\\${c}`));
  });

  it('não dobra linha que cabe exatamente em 75 octetos', () => {
    // "SUMMARY:" (8) + 67 octetos = 75 octetos exatos
    const titulo = 'x'.repeat(67);
    const ics = buildIcs([fonte(diario, titulo)], opcoes({ showDetails: true }));
    expect(ics).toContain(`\r\nSUMMARY:${titulo}\r\n`);
    expect(ics).not.toMatch(/SUMMARY:x+\r\n x/);
  });
});

describe('buildIcs — escape de texto', () => {
  it('escapa barra invertida, ponto e vírgula, vírgula e quebra de linha', () => {
    const titulo = 'A\\B; C, D\nE';
    const [ev] = eventos(buildIcs([fonte(diario, titulo)], opcoes({ showDetails: true })));
    expect(valor(ev, 'SUMMARY')).toBe('A\\\\B\\; C\\, D\\nE');
  });

  it('converte CRLF do texto em \\n escapado, sem quebra real', () => {
    const [ev] = eventos(buildIcs([fonte(diario, 'linha1\r\nlinha2')], opcoes({ showDetails: true })));
    expect(valor(ev, 'SUMMARY')).toBe('linha1\\nlinha2');
  });
});

describe('buildIcs — VEVENT, UID e DTSTART', () => {
  it('gera um VEVENT por horário do plano', () => {
    const p = plano('med-1', { type: 'daily', times: ['08:00', '20:00'] });
    expect(eventos(buildIcs([fonte(p)], opcoes()))).toHaveLength(2);
  });

  it('usa UID estável <planId>-<HHMM>@rotina-saudavel', () => {
    const p = plano('med-1', { type: 'daily', times: ['08:00', '20:30'] });
    const uids = eventos(buildIcs([fonte(p)], opcoes())).map((e) => valor(e, 'UID'));
    expect(uids).toEqual(['med-1-0800@rotina-saudavel', 'med-1-2030@rotina-saudavel']);
  });

  it('UID não muda entre exportações com DTSTAMP diferente', () => {
    const a = eventos(buildIcs([fonte(diario)], opcoes()));
    const b = eventos(buildIcs([fonte(diario)], opcoes({ generatedAtUtc: '2027-01-05T09:00:00.000Z' })));
    expect(valor(a[0], 'UID')).toBe(valor(b[0], 'UID'));
  });

  it('UIDs são únicos com vários planos', () => {
    const p1 = plano('med-1', { type: 'daily', times: ['08:00'] });
    const p2 = plano('agua', { type: 'daily', times: ['08:00'] }, { moduleType: 'water' });
    const uids = eventos(buildIcs([fonte(p1), fonte(p2)], opcoes())).map((e) => valor(e, 'UID'));
    expect(new Set(uids).size).toBe(2);
  });

  it('DTSTART usa TZID do plano e hora de parede local na data âncora', () => {
    const [ev] = eventos(buildIcs([fonte(diario)], opcoes()));
    expect(propriedade(ev, 'DTSTART')).toBe('DTSTART;TZID=America/Sao_Paulo:20261216T080000');
  });

  it('respeita o fuso de cada plano no TZID', () => {
    const p = plano('med-2', { type: 'daily', times: ['21:15'] }, { timeZoneId: 'Europe/Lisbon' });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(propriedade(ev, 'DTSTART')).toBe('DTSTART;TZID=Europe/Lisbon:20261216T211500');
  });
});

describe('buildIcs — RRULE', () => {
  it('daily ⇒ RRULE:FREQ=DAILY', () => {
    const [ev] = eventos(buildIcs([fonte(diario)], opcoes()));
    expect(valor(ev, 'RRULE')).toBe('FREQ=DAILY');
  });

  it('weekly_days ⇒ FREQ=WEEKLY;BYDAY com códigos de dia corretos', () => {
    const p = plano('med-3', { type: 'weekly_days', days: [1, 3, 5], times: ['07:00'] });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(valor(ev, 'RRULE')).toBe('FREQ=WEEKLY;BYDAY=MO,WE,FR');
  });

  it('weekly_days mapeia domingo (0) para SU e sábado (6) para SA', () => {
    const p = plano('med-4', { type: 'weekly_days', days: [0, 6], times: ['07:00'] });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(valor(ev, 'RRULE')).toBe('FREQ=WEEKLY;BYDAY=SU,SA');
  });

  it('interval_days ⇒ FREQ=DAILY;INTERVAL=N', () => {
    const p = plano('med-5', { type: 'interval_days', everyDays: 3, times: ['09:00'] });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(valor(ev, 'RRULE')).toBe('FREQ=DAILY;INTERVAL=3');
  });

  it('daily_window ⇒ um evento diário por horário da janela', () => {
    const p = plano(
      'agua',
      { type: 'daily_window', start: '08:00', end: '10:00', intervalMinutes: 60 },
      { moduleType: 'water' },
    );
    const evs = eventos(buildIcs([fonte(p, 'Água')], opcoes()));
    expect(evs).toHaveLength(3);
    expect(evs.map((e) => valor(e, 'UID'))).toEqual([
      'agua-0800@rotina-saudavel',
      'agua-0900@rotina-saudavel',
      'agua-1000@rotina-saudavel',
    ]);
    for (const e of evs) expect(valor(e, 'RRULE')).toBe('FREQ=DAILY');
  });

  it('once ⇒ sem RRULE e DTSTART na data da regra', () => {
    const p = plano('med-6', { type: 'once', date: '2026-12-20', time: '14:30' });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(propriedade(ev, 'RRULE')).toBeUndefined();
    expect(propriedade(ev, 'DTSTART')).toBe('DTSTART;TZID=America/Sao_Paulo:20261220T143000');
  });

  it('inclui UNTIL quando o plano tem endDate', () => {
    const p = plano('med-7', { type: 'daily', times: ['08:00'] }, { endDate: '2026-12-31' });
    const [ev] = eventos(buildIcs([fonte(p)], opcoes()));
    expect(valor(ev, 'RRULE')).toMatch(/^FREQ=DAILY;UNTIL=20261231(T\d{6}Z?)?$/);
  });

  it('não inclui UNTIL quando o plano não tem endDate', () => {
    const [ev] = eventos(buildIcs([fonte(diario)], opcoes()));
    expect(valor(ev, 'RRULE')).not.toContain('UNTIL');
  });
});

describe('buildIcs — VALARM', () => {
  it('cada VEVENT tem VALARM com ACTION:DISPLAY e TRIGGER:PT0M no horário', () => {
    const ics = buildIcs([fonte(diario)], opcoes());
    const l = linhas(ics);
    const ini = l.indexOf('BEGIN:VALARM');
    const fim = l.indexOf('END:VALARM');
    expect(ini).toBeGreaterThan(l.indexOf('BEGIN:VEVENT'));
    expect(fim).toBeLessThan(l.indexOf('END:VEVENT'));
    const alarme = l.slice(ini, fim);
    expect(alarme).toContain('ACTION:DISPLAY');
    expect(alarme).toContain('TRIGGER:PT0M');
    expect(alarme.some((x) => x.startsWith('DESCRIPTION:'))).toBe(true);
  });

  it('usa TRIGGER negativo quando alarmMinutesBefore > 0', () => {
    const l = linhas(buildIcs([fonte(diario)], opcoes({ alarmMinutesBefore: 10 })));
    expect(l).toContain('TRIGGER:-PT10M');
  });

  it('gera um VALARM para cada VEVENT', () => {
    const p = plano('med-1', { type: 'daily', times: ['08:00', '14:00', '20:00'] });
    const l = linhas(buildIcs([fonte(p)], opcoes()));
    expect(l.filter((x) => x === 'BEGIN:VALARM')).toHaveLength(3);
  });
});

describe('buildIcs — privacidade do texto', () => {
  it('usa texto genérico por padrão no SUMMARY', () => {
    const [ev] = eventos(buildIcs([fonte(diario)], opcoes()));
    expect(valor(ev, 'SUMMARY')).toBe(GENERIC_REMINDER_TEXT);
  });

  it('texto genérico é "Você tem um lembrete programado"', () => {
    expect(GENERIC_REMINDER_TEXT).toBe('Você tem um lembrete programado');
  });

  it('não vaza o nome do medicamento em nenhuma linha quando showDetails é false', () => {
    const ics = buildIcs([fonte(diario, 'Fluoxetina 20 mg tomar com água')], opcoes());
    const desdobrado = linhas(ics).join('\n');
    expect(desdobrado).not.toContain('Fluoxetina');
    expect(desdobrado).not.toContain('tomar com');
  });

  it('VALARM também usa o texto genérico por padrão', () => {
    const l = linhas(buildIcs([fonte(diario, 'Fluoxetina')], opcoes()));
    const ini = l.indexOf('BEGIN:VALARM');
    const desc = l.slice(ini).find((x) => x.startsWith('DESCRIPTION:'));
    expect(desc).toBe(`DESCRIPTION:${GENERIC_REMINDER_TEXT}`);
  });

  it('mostra o título real quando showDetails é true', () => {
    const [ev] = eventos(buildIcs([fonte(diario, 'Losartana 50 mg')], opcoes({ showDetails: true })));
    expect(valor(ev, 'SUMMARY')).toBe('Losartana 50 mg');
  });
});

describe('buildIcs — planos desligados', () => {
  it('não exporta eventos de plano com enabled = false', () => {
    const desligado = plano('med-off', { type: 'daily', times: ['08:00'] }, { enabled: false });
    const evs = eventos(buildIcs([fonte(diario), fonte(desligado)], opcoes()));
    expect(evs.map((e) => valor(e, 'UID'))).toEqual(['med-1-0800@rotina-saudavel']);
  });
});

describe('scheduleFingerprint', () => {
  const planos = (): RecurrencePlan[] => [
    plano('med-1', { type: 'daily', times: ['08:00', '20:00'] }),
    plano('agua', { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, { moduleType: 'water' }),
  ];

  it('é determinístico: mesma entrada ⇒ mesma impressão digital', () => {
    expect(scheduleFingerprint(planos())).toBe(scheduleFingerprint(planos()));
  });

  it('devolve string não vazia', () => {
    const fp = scheduleFingerprint(planos());
    expect(typeof fp).toBe('string');
    expect(fp.length).toBeGreaterThan(0);
  });

  it('muda quando um horário muda', () => {
    const outro = planos();
    outro[0] = plano('med-1', { type: 'daily', times: ['08:30', '20:00'] });
    expect(scheduleFingerprint(outro)).not.toBe(scheduleFingerprint(planos()));
  });

  it('muda quando um horário é acrescentado', () => {
    const outro = planos();
    outro[0] = plano('med-1', { type: 'daily', times: ['08:00', '14:00', '20:00'] });
    expect(scheduleFingerprint(outro)).not.toBe(scheduleFingerprint(planos()));
  });

  it('muda quando a janela de água muda', () => {
    const outro = planos();
    outro[1] = plano('agua', { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 90 }, { moduleType: 'water' });
    expect(scheduleFingerprint(outro)).not.toBe(scheduleFingerprint(planos()));
  });

  it('muda quando os dias da semana mudam', () => {
    const a = [plano('m', { type: 'weekly_days', days: [1, 3], times: ['08:00'] })];
    const b = [plano('m', { type: 'weekly_days', days: [1, 4], times: ['08:00'] })];
    expect(scheduleFingerprint(a)).not.toBe(scheduleFingerprint(b));
  });

  it('muda quando um plano é removido', () => {
    expect(scheduleFingerprint(planos().slice(0, 1))).not.toBe(scheduleFingerprint(planos()));
  });

  it('é determinístico para lista vazia', () => {
    expect(scheduleFingerprint([])).toBe(scheduleFingerprint([]));
  });
});
