import { describe, expect, it } from 'vitest';
import type { IsoUtc, TimeZoneId } from './types';
import {
  completeFocusSession,
  discardFocusSession,
  needsExpiredConfirmation,
  pauseFocusSession,
  resolveExpiredSession,
  resumeFocusSession,
  reviseFocusPlan,
  startFocusSession,
  targetEndsAt,
  validateFocusPlan,
  validSeconds,
  weeklyFocusSummary,
  type FocusPlan,
  type FocusSession,
} from './focus';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const TOQUIO: TimeZoneId = 'Asia/Tokyo';

/** Início padrão: 2026-12-16 10:00 em São Paulo (13:00 UTC). */
const INICIO: IsoUtc = '2026-12-16T13:00:00.000Z';

/** Soma minutos a um instante UTC. */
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

function semMeta(p: FocusPlan): FocusPlan {
  const { weeklyTargetSeconds: _ignorada, ...resto } = p;
  return resto;
}

function iniciar(p: FocusPlan = plano(), inicio: IsoUtc = INICIO, tz: TimeZoneId = SAO_PAULO): FocusSession {
  return startFocusSession(p, 'sessao-1', inicio, tz);
}

/**
 * Recusa = lança um erro de regra. O stub lança "não implementado", então este
 * helper exige outra mensagem para o teste não passar por acidente.
 */
function esperaRecusa(fn: () => unknown): void {
  let erro: unknown;
  try {
    fn();
  } catch (e) {
    erro = e;
  }
  expect(erro).toBeInstanceOf(Error);
  expect((erro as Error).message).not.toBe('não implementado');
}

describe('validateFocusPlan', () => {
  it('aceita um plano com nome, duração-alvo, dias e meta semanal', () => {
    expect(validateFocusPlan(plano())).toEqual({ ok: true });
  });

  it('recusa nome vazio', () => {
    expect(validateFocusPlan(plano({ name: '   ' })).ok).toBe(false);
  });

  it('recusa duração-alvo zero', () => {
    expect(validateFocusPlan(plano({ targetDurationSeconds: 0 })).ok).toBe(false);
  });

  it('recusa meta semanal negativa', () => {
    expect(validateFocusPlan(plano({ weeklyTargetSeconds: -60 })).ok).toBe(false);
  });

  it('aceita plano sem meta semanal', () => {
    expect(validateFocusPlan(semMeta(plano())).ok).toBe(true);
  });
});

describe('reviseFocusPlan', () => {
  it('editar o plano incrementa a revisão e atualiza updatedAtUtc', () => {
    const agora = '2026-12-10T12:00:00.000Z';
    const revisado = reviseFocusPlan(plano(), { name: 'Leitura técnica' }, agora);
    expect(revisado.name).toBe('Leitura técnica');
    expect(revisado.revision).toBe(2);
    expect(revisado.updatedAtUtc).toBe(agora);
    expect(revisado.id).toBe('plano-leitura');
  });
});

describe('startFocusSession', () => {
  it('grava os snapshots de nome, duração-alvo e revisão do plano', () => {
    const s = iniciar(plano({ revision: 4 }));
    expect(s.activityNameSnapshot).toBe('Leitura');
    expect(s.targetDurationSecondsSnapshot).toBe(1500);
    expect(s.planRevisionSnapshot).toBe(4);
    expect(s.planId).toBe('plano-leitura');
  });

  it('começa ativa, sem pausas, sem fim e sem origem de encerramento', () => {
    const s = iniciar();
    expect(s.status).toBe('active');
    expect(s.pauses).toEqual([]);
    expect(s.startedAtUtc).toBe(INICIO);
    expect(s.endedAtUtc).toBeUndefined();
    expect(s.endConfirmationSource).toBeUndefined();
    expect(s.timeZoneId).toBe(SAO_PAULO);
  });

  it('grava o dia local do início no fuso informado', () => {
    // 02:30 UTC de 16/12 ainda é 15/12 em São Paulo (UTC−3).
    const s = iniciar(plano(), '2026-12-16T02:30:00.000Z', SAO_PAULO);
    expect(s.localDate).toBe('2026-12-15');
  });

  it('renomear o plano depois do início não altera o snapshot da sessão', () => {
    const p = plano();
    const s = iniciar(p);
    reviseFocusPlan(p, { name: 'Outro nome', targetDurationSeconds: 3600 }, mais(INICIO, 1));
    expect(s.activityNameSnapshot).toBe('Leitura');
    expect(s.targetDurationSecondsSnapshot).toBe(1500);
    expect(s.planRevisionSnapshot).toBe(1);
  });
});

describe('validSeconds', () => {
  it('sem pausas é o tempo decorrido em segundos inteiros', () => {
    const s = iniciar();
    expect(validSeconds(s, mais(INICIO, 10))).toBe(600);
  });

  it('desconta a soma das pausas encerradas', () => {
    let s = iniciar();
    s = pauseFocusSession(s, mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 8));
    s = pauseFocusSession(s, mais(INICIO, 12));
    s = resumeFocusSession(s, mais(INICIO, 14));
    // 20 min decorridos − (3 + 2) min de pausa = 15 min.
    expect(validSeconds(s, mais(INICIO, 20))).toBe(900);
  });

  it('pausa aberta conta até o instante consultado', () => {
    let s = iniciar();
    s = pauseFocusSession(s, mais(INICIO, 10));
    expect(validSeconds(s, mais(INICIO, 30))).toBe(600);
  });

  it('descarta frações de segundo (segundos inteiros)', () => {
    const s = iniciar();
    expect(validSeconds(s, '2026-12-16T13:00:10.900Z')).toBe(10);
  });

  it('mudar o fuso da sessão não altera a duração', () => {
    let s = iniciar();
    s = pauseFocusSession(s, mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 7));
    const outroFuso: FocusSession = { ...s, timeZoneId: TOQUIO };
    expect(validSeconds(outroFuso, mais(INICIO, 30))).toBe(validSeconds(s, mais(INICIO, 30)));
    expect(validSeconds(outroFuso, mais(INICIO, 30))).toBe(28 * 60);
  });
});

describe('pausar e retomar', () => {
  it('pausar abre um intervalo e muda o estado para pausada', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    expect(s.status).toBe('paused');
    expect(s.pauses).toEqual([{ startedAtUtc: mais(INICIO, 5) }]);
  });

  it('retomar fecha o intervalo aberto e volta para ativa', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 9));
    expect(s.status).toBe('active');
    expect(s.pauses).toEqual([{ startedAtUtc: mais(INICIO, 5), endedAtUtc: mais(INICIO, 9) }]);
  });

  it('não altera a sessão original (imutável)', () => {
    const original = iniciar();
    pauseFocusSession(original, mais(INICIO, 5));
    expect(original.status).toBe('active');
    expect(original.pauses).toEqual([]);
  });

  it('recusa pausar uma sessão já pausada (só uma pausa aberta)', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    esperaRecusa(() => pauseFocusSession(s, mais(INICIO, 6)));
  });

  it('recusa retomar uma sessão ativa', () => {
    esperaRecusa(() => resumeFocusSession(iniciar(), mais(INICIO, 5)));
  });

  it('recusa pausar uma sessão concluída', () => {
    const s = completeFocusSession(iniciar(), mais(INICIO, 10));
    esperaRecusa(() => pauseFocusSession(s, mais(INICIO, 11)));
  });

  it('recusa retomar uma sessão descartada', () => {
    const s = discardFocusSession(pauseFocusSession(iniciar(), mais(INICIO, 5)), mais(INICIO, 6));
    esperaRecusa(() => resumeFocusSession(s, mais(INICIO, 7)));
  });

  it('recusa retomar antes do início da pausa', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    esperaRecusa(() => resumeFocusSession(s, mais(INICIO, 4)));
  });

  it('recusa pausar antes do fim da pausa anterior (sem sobreposição)', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 8));
    esperaRecusa(() => pauseFocusSession(s, mais(INICIO, 7)));
  });

  it('recusa pausar antes do início da sessão', () => {
    esperaRecusa(() => pauseFocusSession(iniciar(), mais(INICIO, -1)));
  });
});

describe('targetEndsAt', () => {
  it('sem pausas é início + duração-alvo', () => {
    expect(targetEndsAt(iniciar())).toBe(mais(INICIO, 25));
  });

  it('pausas encerradas empurram o horário-alvo', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 15));
    expect(targetEndsAt(s)).toBe(mais(INICIO, 35));
  });
});

describe('completeFocusSession', () => {
  it('encerramento normal grava fim, tempo válido e origem "normal"', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 7));
    const fim = completeFocusSession(s, mais(INICIO, 20));
    expect(fim.status).toBe('completed');
    expect(fim.endedAtUtc).toBe(mais(INICIO, 20));
    expect(fim.endConfirmationSource).toBe('normal');
    expect(fim.validSeconds).toBe(18 * 60);
  });

  it('encerrar uma sessão pausada fecha a pausa e não conta o tempo pausado', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 10));
    const fim = completeFocusSession(s, mais(INICIO, 20));
    expect(fim.status).toBe('completed');
    expect(fim.pauses.every((p) => p.endedAtUtc !== undefined)).toBe(true);
    expect(fim.validSeconds).toBe(600);
  });

  it('recusa encerrar uma sessão já concluída', () => {
    const s = completeFocusSession(iniciar(), mais(INICIO, 10));
    esperaRecusa(() => completeFocusSession(s, mais(INICIO, 12)));
  });

  it('recusa encerrar uma sessão descartada', () => {
    const s = discardFocusSession(iniciar(), mais(INICIO, 10));
    esperaRecusa(() => completeFocusSession(s, mais(INICIO, 12)));
  });

  it('recusa encerrar antes do início', () => {
    esperaRecusa(() => completeFocusSession(iniciar(), mais(INICIO, -5)));
  });
});

describe('discardFocusSession', () => {
  it('descartar muda o estado e registra a origem "discarded"', () => {
    const s = discardFocusSession(iniciar(), mais(INICIO, 10));
    expect(s.status).toBe('discarded');
    expect(s.endConfirmationSource).toBe('discarded');
    expect(s.endedAtUtc).toBe(mais(INICIO, 10));
  });

  it('recusa descartar uma sessão concluída', () => {
    const s = completeFocusSession(iniciar(), mais(INICIO, 10));
    esperaRecusa(() => discardFocusSession(s, mais(INICIO, 11)));
  });
});

describe('sessão vencida', () => {
  it('sessão ativa depois do horário-alvo precisa de confirmação', () => {
    expect(needsExpiredConfirmation(iniciar(), mais(INICIO, 90))).toBe(true);
  });

  it('sessão ativa antes do horário-alvo não precisa de confirmação', () => {
    expect(needsExpiredConfirmation(iniciar(), mais(INICIO, 10))).toBe(false);
  });

  it('o horário-alvo considera as pausas encerradas', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 15));
    // Alvo empurrado para +35 min: aos 30 min ainda não venceu.
    expect(needsExpiredConfirmation(s, mais(INICIO, 30))).toBe(false);
  });

  it('sessão pausada não pede confirmação de vencida', () => {
    const s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    expect(needsExpiredConfirmation(s, mais(INICIO, 300))).toBe(false);
  });

  it('sessão concluída não pede confirmação de vencida', () => {
    const s = completeFocusSession(iniciar(), mais(INICIO, 10));
    expect(needsExpiredConfirmation(s, mais(INICIO, 300))).toBe(false);
  });

  it('nunca encerra sozinha: verificar não muda a sessão', () => {
    const s = iniciar();
    expect(needsExpiredConfirmation(s, mais(INICIO, 600))).toBe(true);
    expect(s.status).toBe('active');
    expect(s.endedAtUtc).toBeUndefined();
    expect(s.endConfirmationSource).toBeUndefined();
  });

  it('"registrar até o horário-alvo" fecha no alvo com origem expired_target', () => {
    let s = pauseFocusSession(iniciar(), mais(INICIO, 5));
    s = resumeFocusSession(s, mais(INICIO, 10));
    const fim = resolveExpiredSession(s, { kind: 'until_target' }, mais(INICIO, 180));
    expect(fim.status).toBe('completed');
    expect(fim.endedAtUtc).toBe(mais(INICIO, 30));
    expect(fim.endConfirmationSource).toBe('expired_target');
    expect(fim.validSeconds).toBe(1500);
  });

  it('"ajustar o fim" aceita um instante entre o início e agora com origem expired_manual', () => {
    const fim = resolveExpiredSession(iniciar(), { kind: 'manual_end', endedAtUtc: mais(INICIO, 40) }, mais(INICIO, 180));
    expect(fim.status).toBe('completed');
    expect(fim.endedAtUtc).toBe(mais(INICIO, 40));
    expect(fim.endConfirmationSource).toBe('expired_manual');
    expect(fim.validSeconds).toBe(2400);
  });

  it('"ajustar o fim" recusa um instante antes do início', () => {
    esperaRecusa(() =>
      resolveExpiredSession(iniciar(), { kind: 'manual_end', endedAtUtc: mais(INICIO, -1) }, mais(INICIO, 180)),
    );
  });

  it('"ajustar o fim" recusa um instante depois de agora', () => {
    esperaRecusa(() =>
      resolveExpiredSession(iniciar(), { kind: 'manual_end', endedAtUtc: mais(INICIO, 181) }, mais(INICIO, 180)),
    );
  });

  it('"descartar" muda o estado com origem discarded', () => {
    const fim = resolveExpiredSession(iniciar(), { kind: 'discard' }, mais(INICIO, 180));
    expect(fim.status).toBe('discarded');
    expect(fim.endConfirmationSource).toBe('discarded');
  });
});

describe('weeklyFocusSummary', () => {
  function concluida(id: string, planId: string, inicio: IsoUtc, minutos: number): FocusSession {
    const p = plano({ id: planId });
    return completeFocusSession(startFocusSession(p, id, inicio, SAO_PAULO), mais(inicio, minutos));
  }

  const leitura = plano();
  const violao = semMeta(plano({ id: 'plano-violao', name: 'Violão' }));

  it('soma o tempo válido das sessões concluídas do plano na semana, com a meta', () => {
    // Semana de segunda 14/12 a domingo 20/12/2026.
    const sessoes = [
      concluida('a', leitura.id, '2026-12-14T13:00:00.000Z', 30),
      concluida('b', leitura.id, '2026-12-20T13:00:00.000Z', 20),
    ];
    const resumo = weeklyFocusSummary([leitura], sessoes, '2026-12-16');
    expect(resumo).toEqual([{ planId: leitura.id, validSeconds: 3000, weeklyTargetSeconds: 7200 }]);
  });

  it('ignora sessões fora da semana (domingo anterior e segunda seguinte)', () => {
    const sessoes = [
      concluida('a', leitura.id, '2026-12-13T13:00:00.000Z', 30),
      concluida('b', leitura.id, '2026-12-21T13:00:00.000Z', 30),
      concluida('c', leitura.id, '2026-12-15T13:00:00.000Z', 10),
    ];
    const resumo = weeklyFocusSummary([leitura], sessoes, '2026-12-16');
    expect(resumo.find((r) => r.planId === leitura.id)?.validSeconds).toBe(600);
  });

  it('usa o dia local do início, não o dia UTC', () => {
    // 21/12 01:00 UTC ainda é domingo 20/12 em São Paulo.
    const sessoes = [concluida('a', leitura.id, '2026-12-21T01:00:00.000Z', 10)];
    const resumo = weeklyFocusSummary([leitura], sessoes, '2026-12-16');
    expect(resumo.find((r) => r.planId === leitura.id)?.validSeconds).toBe(600);
  });

  it('não conta sessões descartadas nem em andamento', () => {
    const descartada = discardFocusSession(startFocusSession(leitura, 'd', '2026-12-15T13:00:00.000Z', SAO_PAULO), '2026-12-15T14:00:00.000Z');
    const ativa = startFocusSession(leitura, 'e', '2026-12-16T13:00:00.000Z', SAO_PAULO);
    const resumo = weeklyFocusSummary([leitura], [descartada, ativa], '2026-12-16');
    expect(resumo.find((r) => r.planId === leitura.id)?.validSeconds).toBe(0);
  });

  it('separa os totais por atividade', () => {
    const sessoes = [
      concluida('a', leitura.id, '2026-12-15T13:00:00.000Z', 30),
      concluida('b', violao.id, '2026-12-15T15:00:00.000Z', 15),
    ];
    const resumo = weeklyFocusSummary([leitura, violao], sessoes, '2026-12-16');
    expect(resumo.find((r) => r.planId === leitura.id)).toEqual({ planId: leitura.id, validSeconds: 1800, weeklyTargetSeconds: 7200 });
    expect(resumo.find((r) => r.planId === violao.id)?.validSeconds).toBe(900);
    expect(resumo.find((r) => r.planId === violao.id)?.weeklyTargetSeconds).toBeUndefined();
  });
});
