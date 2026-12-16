import { describe, expect, it } from 'vitest';
import type { IsoUtc, TimeZoneId } from './types';
import {
  pauseFocusSession,
  resolveExpiredSession,
  resumeFocusSession,
  startFocusSession,
  validateFocusPlan,
  type FocusPlan,
  type FocusSession,
} from './focus';

/** Testes da revisão (Sentinela) de T-102. */

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
/** 2026-12-16 10:00 em São Paulo. */
const INICIO: IsoUtc = '2026-12-16T13:00:00.000Z';

function mais(base: IsoUtc, minutos: number): IsoUtc {
  return new Date(Date.parse(base) + minutos * 60_000).toISOString();
}

function plano(extra: Partial<FocusPlan> = {}): FocusPlan {
  return {
    id: 'plano-leitura',
    name: 'Leitura',
    targetDurationSeconds: 25 * 60,
    weekdays: [1, 3, 5],
    weeklyTargetSeconds: 120 * 60,
    revision: 1,
    createdAtUtc: '2026-12-01T12:00:00.000Z',
    updatedAtUtc: '2026-12-01T12:00:00.000Z',
    ...extra,
  };
}

function iniciar(p: FocusPlan = plano()): FocusSession {
  return startFocusSession(p, 'sessao-1', INICIO, SAO_PAULO);
}

function erros(p: FocusPlan): string[] {
  const r = validateFocusPlan(p);
  return r.ok ? [] : r.errors;
}

describe('resolveExpiredSession — só para sessão vencida', () => {
  it('recusa "até o alvo" antes do horário-alvo (alvo 600 s, resolvida 1 min depois)', () => {
    const s = iniciar(plano({ targetDurationSeconds: 600 }));
    expect(() => resolveExpiredSession(s, { kind: 'until_target' }, mais(INICIO, 1))).toThrow(/vencida/);
  });

  it('recusa "ajustar o fim" e "descartar" em sessão ainda não vencida', () => {
    const s = iniciar(plano({ targetDurationSeconds: 600 }));
    expect(() =>
      resolveExpiredSession(s, { kind: 'manual_end', endedAtUtc: mais(INICIO, 1) }, mais(INICIO, 2)),
    ).toThrow(/vencida/);
    expect(() => resolveExpiredSession(s, { kind: 'discard' }, mais(INICIO, 2))).toThrow(/vencida/);
  });

  it('recusa sessão pausada (não é vencida)', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    expect(() => resolveExpiredSession(s, { kind: 'until_target' }, mais(INICIO, 300))).toThrow(/vencida/);
  });

  it('"até o alvo" nunca grava fim depois de agora', () => {
    const agora = mais(INICIO, 26);
    const fim = resolveExpiredSession(iniciar(), { kind: 'until_target' }, agora);
    expect(Date.parse(fim.endedAtUtc ?? '')).toBeLessThanOrEqual(Date.parse(agora));
    expect(fim.validSeconds).toBe(1500);
  });
});

describe('resolveExpiredSession — fim manual e pausas encerradas', () => {
  /** Pausa de 10:05 a 10:15; alvo empurrado para 10:35; agora 13:00. */
  function comPausa(): FocusSession {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    return resumeFocusSession(s, mais(INICIO, 15));
  }

  it('fim dentro de uma pausa encerrada corta a pausa nesse fim', () => {
    const fim = resolveExpiredSession(comPausa(), { kind: 'manual_end', endedAtUtc: mais(INICIO, 10) }, mais(INICIO, 180));
    expect(fim.pauses).toEqual([{ startedAtUtc: mais(INICIO, 5), endedAtUtc: mais(INICIO, 10) }]);
    expect(fim.validSeconds).toBe(300);
  });

  it('fim antes de uma pausa encerrada remove a pausa', () => {
    const fim = resolveExpiredSession(comPausa(), { kind: 'manual_end', endedAtUtc: mais(INICIO, 3) }, mais(INICIO, 180));
    expect(fim.pauses).toEqual([]);
    expect(fim.validSeconds).toBe(180);
  });

  it('nenhuma pausa gravada termina depois do fim da sessão', () => {
    // Pausa feita já depois do alvo (10:40–10:45): alvo = 10:30.
    let s = pauseFocusSession(iniciar(), mais(INICIO, 40));
    s = resumeFocusSession(s, mais(INICIO, 45));
    const fim = resolveExpiredSession(s, { kind: 'until_target' }, mais(INICIO, 180));
    const end = Date.parse(fim.endedAtUtc ?? '');
    for (const p of fim.pauses) expect(Date.parse(p.endedAtUtc ?? '')).toBeLessThanOrEqual(end);
  });
});

describe('validateFocusPlan — revisão', () => {
  it('aceita nome com 120 caracteres e recusa com 121', () => {
    expect(erros(plano({ name: 'a'.repeat(120) }))).toEqual([]);
    expect(erros(plano({ name: 'a'.repeat(121) })).join(' ')).toMatch(/120/);
  });

  it('recusa dias da semana repetidos', () => {
    expect(erros(plano({ weekdays: [1, 1, 3] })).join(' ')).toMatch(/repetidos/);
  });
});
