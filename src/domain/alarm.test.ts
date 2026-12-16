import { describe, expect, it } from 'vitest';
import { buildAlarmLink, IOS_SHORTCUT_NAME, type AlarmLink } from './alarm';

function href(link: AlarmLink): string {
  if (link.kind !== 'url') throw new Error(`esperava url, veio ${link.kind}`);
  return link.href;
}

/** Extras do `intent:` Android, no formato `chave=valor` separados por `;`. */
function extras(h: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const parte of h.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) m.set(parte.slice(0, i), parte.slice(i + 1));
  }
  return m;
}

describe('buildAlarmLink — Android', () => {
  it('devolve kind url', () => {
    expect(buildAlarmLink('android', '08:05', 'Lembrete').kind).toBe('url');
  });

  it('começa com intent:#Intent;action=android.intent.action.SET_ALARM; e termina com ;end', () => {
    const h = href(buildAlarmLink('android', '08:05', 'Lembrete'));
    expect(h.startsWith('intent:#Intent;action=android.intent.action.SET_ALARM;')).toBe(true);
    expect(h.endsWith(';end')).toBe(true);
  });

  it('preenche HOUR e MINUTES como inteiros', () => {
    const e = extras(href(buildAlarmLink('android', '08:05', 'Lembrete')));
    expect(Number(e.get('i.android.intent.extra.alarm.HOUR'))).toBe(8);
    expect(Number(e.get('i.android.intent.extra.alarm.MINUTES'))).toBe(5);
  });

  it('aceita meia-noite e 23:59', () => {
    const a = extras(href(buildAlarmLink('android', '00:00', 'x')));
    expect(Number(a.get('i.android.intent.extra.alarm.HOUR'))).toBe(0);
    expect(Number(a.get('i.android.intent.extra.alarm.MINUTES'))).toBe(0);
    const b = extras(href(buildAlarmLink('android', '23:59', 'x')));
    expect(Number(b.get('i.android.intent.extra.alarm.HOUR'))).toBe(23);
    expect(Number(b.get('i.android.intent.extra.alarm.MINUTES'))).toBe(59);
  });

  it('inclui MESSAGE como extra de string codificado', () => {
    const e = extras(href(buildAlarmLink('android', '08:05', 'Hora do remédio')));
    const msg = e.get('S.android.intent.extra.alarm.MESSAGE');
    expect(msg).toBeDefined();
    expect(decodeURIComponent(msg ?? '')).toBe('Hora do remédio');
    expect(msg).not.toContain(' ');
  });

  it('codifica ; = # e acentos no MESSAGE para não quebrar a estrutura do intent', () => {
    const rotulo = 'A;B=C#D ção%';
    const h = href(buildAlarmLink('android', '08:05', rotulo));
    const e = extras(h);
    const msg = e.get('S.android.intent.extra.alarm.MESSAGE') ?? '';
    expect(msg).not.toMatch(/[;=# ]/);
    expect(decodeURIComponent(msg)).toBe(rotulo);
    expect(h.endsWith(';end')).toBe(true);
    expect(Number(e.get('i.android.intent.extra.alarm.HOUR'))).toBe(8);
  });
});

describe('buildAlarmLink — iPhone', () => {
  it('monta shortcuts://run-shortcut com name, input=text e text=HH:MM', () => {
    const h = href(buildAlarmLink('ios', '08:05', 'Lembrete'));
    expect(h.startsWith('shortcuts://run-shortcut?')).toBe(true);
    const params = new URL(h).searchParams;
    expect(params.get('name')).toBe(IOS_SHORTCUT_NAME);
    expect(params.get('input')).toBe('text');
    expect(params.get('text')).toBe('08:05');
  });

  it('codifica o espaço do nome do Atalho como %20, não +', () => {
    const h = href(buildAlarmLink('ios', '08:05', 'Lembrete'));
    expect(h).toContain(`name=${encodeURIComponent(IOS_SHORTCUT_NAME)}`);
    expect(h).toContain('name=Rotina%20Criar%20Alarme');
    expect(h).not.toContain('+');
  });

  it('codifica os dois-pontos do horário', () => {
    const h = href(buildAlarmLink('ios', '21:30', 'Lembrete'));
    expect(h).toContain('text=21%3A30');
  });

  it('nome do Atalho é "Rotina Criar Alarme"', () => {
    expect(IOS_SHORTCUT_NAME).toBe('Rotina Criar Alarme');
  });
});

describe('buildAlarmLink — outras plataformas e entradas inválidas', () => {
  it('devolve unsupported com motivo para plataforma other', () => {
    const link = buildAlarmLink('other', '08:05', 'Lembrete');
    expect(link.kind).toBe('unsupported');
    if (link.kind === 'unsupported') expect(link.reason.length).toBeGreaterThan(0);
  });

  it.each(['25:00', '08:60', '8:05', 'abc', ''])('devolve unsupported para horário inválido "%s"', (hora) => {
    expect(buildAlarmLink('android', hora, 'x').kind).toBe('unsupported');
    expect(buildAlarmLink('ios', hora, 'x').kind).toBe('unsupported');
  });
});
