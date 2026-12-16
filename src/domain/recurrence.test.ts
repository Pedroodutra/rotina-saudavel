import { describe, expect, it } from 'vitest';
import type { LocalDate, Occurrence, RecurrencePlan, RecurrenceRule, TimeZoneId } from './types';
import { expandPlan, occurrenceKey, validateRule } from './recurrence';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const NOVA_YORK: TimeZoneId = 'America/New_York';

function plano(rule: RecurrenceRule, extra: Partial<RecurrencePlan> = {}): RecurrencePlan {
  return {
    id: 'plano-1',
    moduleType: 'medication',
    rule,
    anchorDate: '2026-12-01',
    timeZoneId: SAO_PAULO,
    enabled: true,
    ...extra,
  };
}

function datas(ocorrencias: Occurrence[]): LocalDate[] {
  return ocorrencias.map((o) => o.localDate);
}

function pares(ocorrencias: Occurrence[]): string[] {
  return ocorrencias.map((o) => `${o.localDate} ${o.localTime}`);
}

/** Garante que o item existe (falha clara em vez de `!`). */
function def<T>(valor: T | undefined): T {
  if (valor === undefined) throw new Error('item esperado não encontrado');
  return valor;
}

/** Exige erro de validação de verdade, não o "não implementado" do andaime. */
function esperaErroDeValidacao(acao: () => unknown): void {
  let erro: unknown;
  try {
    acao();
  } catch (e) {
    erro = e;
  }
  expect(erro).toBeInstanceOf(Error);
  expect((erro as Error).message).not.toMatch(/não implementado/);
}

function instante(utc: string): number {
  return new Date(utc).getTime();
}

function erros(resultado: ReturnType<typeof validateRule>): string[] {
  return resultado.ok ? [] : resultado.errors;
}

describe('expandPlan — daily', () => {
  it('gera uma ocorrência por dia no intervalo inclusivo de datas', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['08:00'] }), '2026-12-14', '2026-12-16');
    expect(datas(ocorrencias)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
  });

  it('gera todos os horários do dia em ordem cronológica (08:00 e 20:00)', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['08:00', '20:00'] }), '2026-12-14', '2026-12-15');
    expect(pares(ocorrencias)).toEqual([
      '2026-12-14 08:00',
      '2026-12-14 20:00',
      '2026-12-15 08:00',
      '2026-12-15 20:00',
    ]);
  });

  it('ordena cronologicamente mesmo quando os horários vêm fora de ordem', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['20:00', '08:00'] }), '2026-12-14', '2026-12-14');
    expect(pares(ocorrencias)).toEqual(['2026-12-14 08:00', '2026-12-14 20:00']);
  });

  it('preenche os campos da ocorrência a partir do plano e do fuso', () => {
    const [o] = expandPlan(
      plano({ type: 'daily', times: ['08:00'] }, { id: 'agua-1', moduleType: 'water' }),
      '2026-12-16',
      '2026-12-16',
    );
    expect(o).toMatchObject({
      planId: 'agua-1',
      moduleType: 'water',
      localDate: '2026-12-16',
      localTime: '08:00',
      resolvedLocalTime: '08:00',
      timeZoneId: SAO_PAULO,
    });
    expect(instante(def(o).scheduledAtUtc)).toBe(instante('2026-12-16T11:00:00.000Z'));
    expect(def(o).occurrenceKey).toBe(occurrenceKey('agua-1', '2026-12-16', '08:00', SAO_PAULO));
  });

  it('um único dia (from = to) gera só aquele dia', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['08:00'] }), '2026-12-16', '2026-12-16');
    expect(datas(ocorrencias)).toEqual(['2026-12-16']);
  });

  it('devolve lista vazia quando from é depois de to', () => {
    expect(expandPlan(plano({ type: 'daily', times: ['08:00'] }), '2026-12-16', '2026-12-15')).toEqual([]);
  });

  it('atravessa a virada de mês e de ano', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['08:00'] }), '2026-12-31', '2027-01-01');
    expect(datas(ocorrencias)).toEqual(['2026-12-31', '2027-01-01']);
  });
});

describe('expandPlan — início, fim e ativação', () => {
  it('não gera nada antes de anchorDate', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['08:00'] }, { anchorDate: '2026-12-15' }),
      '2026-12-13',
      '2026-12-16',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-15', '2026-12-16']);
  });

  it('inclui endDate e não gera nada depois dele', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['08:00'] }, { endDate: '2026-12-15' }),
      '2026-12-14',
      '2026-12-17',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-14', '2026-12-15']);
  });

  it('sem endDate o plano continua indefinidamente', () => {
    const ocorrencias = expandPlan(plano({ type: 'daily', times: ['08:00'] }), '2030-01-01', '2030-01-02');
    expect(datas(ocorrencias)).toEqual(['2030-01-01', '2030-01-02']);
  });

  it('devolve lista vazia quando o intervalo pedido termina antes de anchorDate', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['08:00'] }, { anchorDate: '2026-12-20' }),
      '2026-12-01',
      '2026-12-10',
    );
    expect(ocorrencias).toEqual([]);
  });

  it('devolve lista vazia quando o plano está desativado', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['08:00'] }, { enabled: false }),
      '2026-12-14',
      '2026-12-16',
    );
    expect(ocorrencias).toEqual([]);
  });
});

describe('expandPlan — weekly_days', () => {
  it('gera só nos dias da semana escolhidos (segunda, quarta e sexta)', () => {
    // 2026-12-14 é segunda-feira.
    const ocorrencias = expandPlan(
      plano({ type: 'weekly_days', days: [1, 3, 5], times: ['07:00'] }),
      '2026-12-13',
      '2026-12-20',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-14', '2026-12-16', '2026-12-18']);
  });

  it('domingo é 0 e sábado é 6', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'weekly_days', days: [0, 6], times: ['09:00'] }),
      '2026-12-14',
      '2026-12-20',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-19', '2026-12-20']);
  });

  it('usa o dia da semana local, não o UTC (segunda 22:00 em São Paulo é terça em UTC)', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'weekly_days', days: [1], times: ['22:00'] }),
      '2026-12-14',
      '2026-12-15',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-14']);
    expect(instante(def(ocorrencias[0]).scheduledAtUtc)).toBe(instante('2026-12-15T01:00:00.000Z'));
  });

  it('gera vários horários em cada dia escolhido', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'weekly_days', days: [3], times: ['08:00', '20:00'] }),
      '2026-12-14',
      '2026-12-20',
    );
    expect(pares(ocorrencias)).toEqual(['2026-12-16 08:00', '2026-12-16 20:00']);
  });
});

describe('expandPlan — interval_days', () => {
  it('a cada 3 dias ancorado em anchorDate', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'interval_days', everyDays: 3, times: ['08:00'] }, { anchorDate: '2026-12-01' }),
      '2026-12-01',
      '2026-12-10',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  });

  it('mantém a fase da âncora quando a janela pedida começa depois dela', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'interval_days', everyDays: 3, times: ['08:00'] }, { anchorDate: '2026-12-01' }),
      '2026-12-05',
      '2026-12-12',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-07', '2026-12-10']);
  });

  it('everyDays = 1 equivale a diário', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'interval_days', everyDays: 1, times: ['08:00'] }),
      '2026-12-14',
      '2026-12-16',
    );
    expect(datas(ocorrencias)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
  });

  it('conta dias de calendário mesmo atravessando a mudança de horário de verão', () => {
    const ocorrencias = expandPlan(
      plano(
        { type: 'interval_days', everyDays: 2, times: ['08:00'] },
        { anchorDate: '2026-03-06', timeZoneId: NOVA_YORK },
      ),
      '2026-03-06',
      '2026-03-12',
    );
    expect(datas(ocorrencias)).toEqual(['2026-03-06', '2026-03-08', '2026-03-10', '2026-03-12']);
  });
});

describe('expandPlan — once', () => {
  it('gera uma única ocorrência na data e hora da regra', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'once', date: '2026-12-16', time: '15:30' }),
      '2026-12-01',
      '2026-12-31',
    );
    expect(pares(ocorrencias)).toEqual(['2026-12-16 15:30']);
    expect(instante(def(ocorrencias[0]).scheduledAtUtc)).toBe(instante('2026-12-16T18:30:00.000Z'));
  });

  it('não gera nada quando a data está fora do intervalo pedido', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'once', date: '2026-12-16', time: '15:30' }),
      '2026-12-17',
      '2026-12-31',
    );
    expect(ocorrencias).toEqual([]);
  });
});

describe('expandPlan — daily_window (água)', () => {
  it('08:00–22:00 a cada 60 min gera 15 ocorrências por dia (08:00 … 22:00)', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, { moduleType: 'water' }),
      '2026-12-16',
      '2026-12-16',
    );
    expect(ocorrencias).toHaveLength(15);
    expect(def(ocorrencias[0]).localTime).toBe('08:00');
    expect(def(ocorrencias[14]).localTime).toBe('22:00');
  });

  it('08:00–22:10 a cada 60 min não acrescenta 22:10', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily_window', start: '08:00', end: '22:10', intervalMinutes: 60 }, { moduleType: 'water' }),
      '2026-12-16',
      '2026-12-16',
    );
    expect(ocorrencias).toHaveLength(15);
    expect(ocorrencias.map((o) => o.localTime)).not.toContain('22:10');
  });

  it('repete os horários da janela em cada dia do intervalo', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, { moduleType: 'water' }),
      '2026-12-14',
      '2026-12-16',
    );
    expect(ocorrencias).toHaveLength(45);
  });

  it('todas as chaves de um dia são distintas', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 15 }, { moduleType: 'water' }),
      '2026-12-16',
      '2026-12-16',
    );
    const chaves = new Set(ocorrencias.map((o) => o.occurrenceKey));
    expect(chaves.size).toBe(ocorrencias.length);
  });
});

// Âncora anterior às datas de horário de verão de 2026 testadas abaixo.
const ANCORA_DST = '2026-01-01';

describe('expandPlan — horário de verão (device_local)', () => {
  it('horário inexistente: 02:30 em Nova York em 2026-03-08 vira 03:00 efetivo, mantendo 02:30 nominal', () => {
    const [o] = expandPlan(
      plano({ type: 'daily', times: ['02:30'] }, { timeZoneId: NOVA_YORK, anchorDate: ANCORA_DST }),
      '2026-03-08',
      '2026-03-08',
    );
    expect(def(o).localTime).toBe('02:30');
    expect(def(o).resolvedLocalTime).toBe('03:00');
    expect(instante(def(o).scheduledAtUtc)).toBe(instante('2026-03-08T07:00:00.000Z'));
  });

  it('horário inexistente: a chave usa o horário nominal, não o efetivo', () => {
    const [o] = expandPlan(
      plano({ type: 'daily', times: ['02:30'] }, { timeZoneId: NOVA_YORK, anchorDate: ANCORA_DST }),
      '2026-03-08',
      '2026-03-08',
    );
    expect(def(o).occurrenceKey).toBe(occurrenceKey('plano-1', '2026-03-08', '02:30', NOVA_YORK));
    expect(def(o).occurrenceKey).not.toBe(occurrenceKey('plano-1', '2026-03-08', '03:00', NOVA_YORK));
  });

  it('nos dias vizinhos ao buraco o horário efetivo é igual ao nominal', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['02:30'] }, { timeZoneId: NOVA_YORK, anchorDate: ANCORA_DST }),
      '2026-03-07',
      '2026-03-09',
    );
    expect(ocorrencias.map((o) => o.resolvedLocalTime)).toEqual(['02:30', '03:00', '02:30']);
  });

  it('horário repetido: 01:30 em Nova York em 2026-11-01 gera uma só ocorrência, na primeira passagem (EDT)', () => {
    const ocorrencias = expandPlan(
      plano({ type: 'daily', times: ['01:30'] }, { timeZoneId: NOVA_YORK, anchorDate: ANCORA_DST }),
      '2026-11-01',
      '2026-11-01',
    );
    expect(ocorrencias).toHaveLength(1);
    expect(def(ocorrencias[0]).resolvedLocalTime).toBe('01:30');
    expect(instante(def(ocorrencias[0]).scheduledAtUtc)).toBe(instante('2026-11-01T05:30:00.000Z'));
  });

  it('daily_window atravessando o buraco mantém os horários nominais e chaves distintas', () => {
    const ocorrencias = expandPlan(
      plano(
        { type: 'daily_window', start: '01:00', end: '04:00', intervalMinutes: 30 },
        { moduleType: 'water', timeZoneId: NOVA_YORK, anchorDate: ANCORA_DST },
      ),
      '2026-03-08',
      '2026-03-08',
    );
    expect(ocorrencias.map((o) => o.localTime)).toEqual(['01:00', '01:30', '02:00', '02:30', '03:00', '03:30', '04:00']);
    const doBuraco = ocorrencias.filter((o) => o.localTime === '02:00' || o.localTime === '02:30');
    expect(doBuraco.map((o) => o.resolvedLocalTime)).toEqual(['03:00', '03:00']);
    expect(new Set(ocorrencias.map((o) => o.occurrenceKey)).size).toBe(7);
  });

  it('device_local: o mesmo plano em outro fuso mantém a hora de parede e muda o instante UTC', () => {
    const regra: RecurrenceRule = { type: 'daily', times: ['08:00'] };
    const [sp] = expandPlan(plano(regra, { timeZoneId: SAO_PAULO }), '2026-12-16', '2026-12-16');
    const [ny] = expandPlan(plano(regra, { timeZoneId: NOVA_YORK }), '2026-12-16', '2026-12-16');
    expect(def(sp).localTime).toBe('08:00');
    expect(def(ny).localTime).toBe('08:00');
    expect(instante(def(sp).scheduledAtUtc)).toBe(instante('2026-12-16T11:00:00.000Z'));
    expect(instante(def(ny).scheduledAtUtc)).toBe(instante('2026-12-16T13:00:00.000Z'));
    expect(def(ny).timeZoneId).toBe(NOVA_YORK);
    expect(def(sp).occurrenceKey).not.toBe(def(ny).occurrenceKey);
  });
});

describe('expandPlan — regra inválida', () => {
  it('lança erro em vez de gerar ocorrências a partir de regra inválida', () => {
    esperaErroDeValidacao(() => expandPlan(plano({ type: 'daily', times: ['25:00'] }), '2026-12-16', '2026-12-16'));
  });
});

describe('occurrenceKey', () => {
  it('é estável: mesma entrada gera a mesma chave', () => {
    const a = occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO);
    const b = occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO);
    expect(a).toBe(b);
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(0);
  });

  it('muda quando o plano muda', () => {
    expect(occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO)).not.toBe(
      occurrenceKey('plano-2', '2026-12-16', '08:00', SAO_PAULO),
    );
  });

  it('muda quando a data local muda', () => {
    expect(occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO)).not.toBe(
      occurrenceKey('plano-1', '2026-12-17', '08:00', SAO_PAULO),
    );
  });

  it('muda quando o horário nominal muda', () => {
    expect(occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO)).not.toBe(
      occurrenceKey('plano-1', '2026-12-16', '08:15', SAO_PAULO),
    );
  });

  it('muda quando o fuso muda', () => {
    expect(occurrenceKey('plano-1', '2026-12-16', '08:00', SAO_PAULO)).not.toBe(
      occurrenceKey('plano-1', '2026-12-16', '08:00', NOVA_YORK),
    );
  });

  it('não colide quando partes concatenadas formariam o mesmo texto', () => {
    // Sem separador, "p1" + "2026…" e "p" + "12026…" poderiam virar a mesma string.
    expect(occurrenceKey('p1', '2026-12-16', '08:00', SAO_PAULO)).not.toBe(
      occurrenceKey('p', '12026-12-16', '08:00', SAO_PAULO),
    );
  });

  it('a chave de expandPlan é idêntica entre duas expansões que se sobrepõem', () => {
    const p = plano({ type: 'daily', times: ['08:00'] });
    const semana = expandPlan(p, '2026-12-14', '2026-12-20');
    const dia = expandPlan(p, '2026-12-16', '2026-12-16');
    const daSemana = semana.find((o) => o.localDate === '2026-12-16');
    expect(def(daSemana).occurrenceKey).toBe(def(dia[0]).occurrenceKey);
  });
});

describe('validateRule', () => {
  it.each<[string, RecurrenceRule]>([
    ['daily com um horário', { type: 'daily', times: ['08:00'] }],
    ['daily com vários horários', { type: 'daily', times: ['08:00', '20:00'] }],
    ['weekly_days com dias distintos', { type: 'weekly_days', days: [0, 3, 6], times: ['07:30'] }],
    ['interval_days com everyDays = 1', { type: 'interval_days', everyDays: 1, times: ['08:00'] }],
    ['interval_days com everyDays = 7', { type: 'interval_days', everyDays: 7, times: ['23:59'] }],
    ['once com data e hora válidas', { type: 'once', date: '2026-12-16', time: '00:00' }],
    ['daily_window válida', { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }],
    ['daily_window com início igual ao fim', { type: 'daily_window', start: '08:00', end: '08:00', intervalMinutes: 15 }],
  ])('aceita %s', (_nome, regra) => {
    expect(validateRule(regra)).toEqual({ ok: true });
  });

  it.each<[string, RecurrenceRule]>([
    ['hora sem zero à esquerda (8:00)', { type: 'daily', times: ['8:00'] }],
    ['hora 24:00', { type: 'daily', times: ['24:00'] }],
    ['minuto 60', { type: 'daily', times: ['08:60'] }],
    ['texto que não é hora', { type: 'daily', times: ['manhã'] }],
  ])('rejeita daily com %s', (_nome, regra) => {
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('rejeita daily sem nenhum horário', () => {
    expect(erros(validateRule({ type: 'daily', times: [] })).length).toBeGreaterThan(0);
  });

  it('rejeita weekly_days sem nenhum dia', () => {
    expect(erros(validateRule({ type: 'weekly_days', days: [], times: ['08:00'] })).length).toBeGreaterThan(0);
  });

  it('rejeita weekly_days com dia repetido', () => {
    expect(erros(validateRule({ type: 'weekly_days', days: [1, 1], times: ['08:00'] })).length).toBeGreaterThan(0);
  });

  it('rejeita weekly_days com dia fora de 0–6', () => {
    const regra = { type: 'weekly_days', days: [7], times: ['08:00'] } as unknown as RecurrenceRule;
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('rejeita weekly_days sem horários', () => {
    expect(erros(validateRule({ type: 'weekly_days', days: [1], times: [] })).length).toBeGreaterThan(0);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejeita interval_days com everyDays = %s', (everyDays) => {
    expect(erros(validateRule({ type: 'interval_days', everyDays, times: ['08:00'] })).length).toBeGreaterThan(0);
  });

  it('rejeita interval_days com horário inválido', () => {
    expect(erros(validateRule({ type: 'interval_days', everyDays: 2, times: ['8h'] })).length).toBeGreaterThan(0);
  });

  it.each(['2026-13-01', '2026-02-30', '16/12/2026', ''])('rejeita once com data inválida "%s"', (date) => {
    expect(erros(validateRule({ type: 'once', date, time: '08:00' })).length).toBeGreaterThan(0);
  });

  it('rejeita once com hora inválida', () => {
    expect(erros(validateRule({ type: 'once', date: '2026-12-16', time: '25:00' })).length).toBeGreaterThan(0);
  });

  it('rejeita daily_window que cruza a meia-noite (início depois do fim)', () => {
    const regra: RecurrenceRule = { type: 'daily_window', start: '22:00', end: '06:00', intervalMinutes: 60 };
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('rejeita daily_window com intervalo abaixo de 15 min', () => {
    const regra: RecurrenceRule = { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 10 };
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('rejeita daily_window com hora em formato inválido', () => {
    const regra: RecurrenceRule = { type: 'daily_window', start: '8:00', end: '22:00', intervalMinutes: 60 };
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('rejeita tipo de regra desconhecido (RRULE arbitrária não é aceita)', () => {
    const regra = { type: 'rrule', rrule: 'FREQ=DAILY' } as unknown as RecurrenceRule;
    expect(erros(validateRule(regra)).length).toBeGreaterThan(0);
  });

  it('devolve mensagens de erro em texto, sem lançar exceção', () => {
    const resultado = validateRule({ type: 'daily', times: ['99:99'] });
    expect(resultado.ok).toBe(false);
    expect(erros(resultado).every((e) => typeof e === 'string' && e.length > 0)).toBe(true);
  });
});
