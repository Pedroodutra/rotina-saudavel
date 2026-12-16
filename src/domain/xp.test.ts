import { describe, expect, it } from 'vitest';
import {
  buildAward,
  buildReversal,
  FOCUS_BLOCK_SECONDS,
  FOCUS_DAILY_CAP_XP,
  focusEligibleSeconds,
  focusRewardKey,
  focusXpDelta,
  levelProgress,
  levelThreshold,
  totalXp,
  TRAINING_COMPLETED_XP,
  trainingRewardKey,
  weeklyAdherencePercent,
  XP_RULES_VERSION,
  type XpEntry,
} from './xp';

const AGORA = '2026-12-16T12:00:00.000Z';

type AwardInput = Omit<XpEntry, 'entryType' | 'awardKey' | 'reversesId'>;

let seq = 0;
function entrada(extra: Partial<AwardInput> = {}): AwardInput {
  seq += 1;
  return {
    id: `xp-${seq}`,
    rewardKey: trainingRewardKey(`occ-${seq}`),
    module: 'training',
    activityRefId: 'plano-treino',
    sourceRef: `sessao-${seq}`,
    localDate: '2026-12-16',
    xpAmount: TRAINING_COMPLETED_XP,
    ruleId: XP_RULES_VERSION,
    createdAtUtc: AGORA,
    ...extra,
  };
}

function premiar(extra: Partial<AwardInput> = {}, existing: readonly XpEntry[] = []): XpEntry {
  const award = buildAward(entrada(extra), existing);
  if (!award) throw new Error('award esperado');
  return award;
}

describe('reward keys', () => {
  it('treino usa a chave training:occ:<occurrenceKey>', () => {
    expect(trainingRewardKey('plano-a|2026-12-16|0')).toBe('training:occ:plano-a|2026-12-16|0');
  });

  it('foco usa a chave focus:session:<id>', () => {
    expect(focusRewardKey('sessao-42')).toBe('focus:session:sessao-42');
  });
});

describe('treino concluído', () => {
  it('vale 40 XP com a chave da ocorrência', () => {
    const award = buildAward(entrada({ rewardKey: trainingRewardKey('occ-x'), xpAmount: TRAINING_COMPLETED_XP }), []);
    expect(award?.xpAmount).toBe(40);
    expect(award?.rewardKey).toBe('training:occ:occ-x');
  });

  it('treino pulado ou descartado (0 XP) não gera lançamento', () => {
    expect(buildAward(entrada({ xpAmount: 0 }), [])).toBeNull();
  });
});

describe('buildAward', () => {
  it('monta um award positivo com awardKey igual à rewardKey e sem reversesId', () => {
    const input = entrada({ xpAmount: 40 });
    const award = buildAward(input, []);
    expect(award).toEqual({ ...input, entryType: 'award', awardKey: input.rewardKey });
    expect(award?.reversesId).toBeUndefined();
  });

  it('recusa um segundo award para a mesma rewardKey', () => {
    const primeiro = premiar({ rewardKey: 'training:occ:dup' });
    expect(buildAward(entrada({ rewardKey: 'training:occ:dup' }), [primeiro])).toBeNull();
  });

  it('recusa novo award para a mesma rewardKey mesmo depois do estorno', () => {
    const primeiro = premiar({ rewardKey: 'focus:session:s1', module: 'focus', xpAmount: 3 });
    const estorno = buildReversal(primeiro, 'rev-1', AGORA, [primeiro]);
    if (!estorno) throw new Error('estorno esperado');
    expect(
      buildAward(entrada({ rewardKey: 'focus:session:s1', module: 'focus', xpAmount: 3 }), [primeiro, estorno]),
    ).toBeNull();
  });

  it('nova sessão depois de um estorno recebe chave nova e é premiada', () => {
    const primeiro = premiar({ rewardKey: focusRewardKey('s1'), module: 'focus', xpAmount: 3 });
    const estorno = buildReversal(primeiro, 'rev-1', AGORA, [primeiro]);
    if (!estorno) throw new Error('estorno esperado');
    const novaChave = focusRewardKey('s2');
    expect(novaChave).not.toBe(primeiro.rewardKey);
    const novo = buildAward(entrada({ rewardKey: novaChave, module: 'focus', xpAmount: 3 }), [primeiro, estorno]);
    expect(novo?.rewardKey).toBe(novaChave);
  });

  it('recusa xpAmount negativo', () => {
    expect(buildAward(entrada({ xpAmount: -5 }), [])).toBeNull();
  });
});

describe('buildReversal', () => {
  it('estorna exatamente o valor negativo do award, apontando para ele', () => {
    const award = premiar({ xpAmount: 40 });
    const estorno = buildReversal(award, 'rev-1', AGORA, [award]);
    expect(estorno).toMatchObject({
      id: 'rev-1',
      entryType: 'reversal',
      rewardKey: award.rewardKey,
      reversesId: award.id,
      module: award.module,
      activityRefId: award.activityRefId,
      localDate: award.localDate,
      xpAmount: -40,
      createdAtUtc: AGORA,
    });
  });

  it('o estorno não carrega awardKey', () => {
    const award = premiar();
    const estorno = buildReversal(award, 'rev-1', AGORA, [award]);
    expect(estorno).not.toBeNull();
    expect(estorno?.awardKey).toBeUndefined();
  });

  it('recusa um segundo estorno do mesmo award', () => {
    const award = premiar();
    const estorno = buildReversal(award, 'rev-1', AGORA, [award]);
    if (!estorno) throw new Error('estorno esperado');
    expect(buildReversal(award, 'rev-2', AGORA, [award, estorno])).toBeNull();
  });

  it('award e estorno somam zero no saldo', () => {
    const award = premiar({ xpAmount: 40 });
    const estorno = buildReversal(award, 'rev-1', AGORA, [award]);
    if (!estorno) throw new Error('estorno esperado');
    expect(totalXp([award, estorno])).toBe(0);
  });
});

describe('focusEligibleSeconds', () => {
  it('limita a sessão à duração-alvo', () => {
    expect(focusEligibleSeconds(3600, 1500)).toBe(1500);
  });

  it('mantém o tempo válido quando ele é menor que a duração-alvo', () => {
    expect(focusEligibleSeconds(1000, 1500)).toBe(1000);
  });
});

describe('focusXpDelta', () => {
  it('dá 1 XP por bloco completo de 5 minutos', () => {
    expect(FOCUS_BLOCK_SECONDS).toBe(300);
    expect(focusXpDelta([1500], 0)).toBe(5);
  });

  it('bloco incompleto não conta', () => {
    expect(focusXpDelta([299], 0)).toBe(0);
  });

  it('soma os segundos das sessões do dia antes de dividir por 300', () => {
    expect(focusXpDelta([200, 200], 0)).toBe(1);
  });

  it('limita o total a 12 XP por atividade por dia', () => {
    expect(FOCUS_DAILY_CAP_XP).toBe(12);
    expect(focusXpDelta([3000, 3000], 0)).toBe(12);
  });

  it('credita só a diferença para o XP já lançado', () => {
    // 400 s já renderam 1 XP; com +500 s o dia tem 900 s = 3 XP, então o delta é 2.
    expect(focusXpDelta([400, 500], 1)).toBe(2);
  });

  it('não credita nada quando o teto já foi lançado', () => {
    expect(focusXpDelta([3600, 600], 12)).toBe(0);
  });

  it('o delta nunca é negativo', () => {
    expect(focusXpDelta([300], 5)).toBe(0);
  });
});

describe('totalXp', () => {
  it('soma awards e estornos do ledger', () => {
    const a = premiar({ xpAmount: 40 });
    const b = premiar({ xpAmount: 7, module: 'focus' });
    const estornoB = buildReversal(b, 'rev-b', AGORA, [a, b]);
    if (!estornoB) throw new Error('estorno esperado');
    expect(totalXp([a, b, estornoB])).toBe(40);
  });

  it('ledger vazio tem 0 XP', () => {
    expect(totalXp([])).toBe(0);
  });

  it('lançamentos antigos continuam valendo (nada decai por inatividade)', () => {
    const antigo = premiar({ xpAmount: 40, localDate: '2025-01-01', createdAtUtc: '2025-01-01T10:00:00.000Z' });
    expect(totalXp([antigo])).toBe(40);
  });
});

describe('levelThreshold', () => {
  it('nível 1 começa em 0 XP', () => {
    expect(levelThreshold(1)).toBe(0);
  });

  it('segue floor(100 × (n − 1)^1,5)', () => {
    expect(levelThreshold(2)).toBe(100);
    expect(levelThreshold(3)).toBe(282);
    expect(levelThreshold(4)).toBe(519);
    expect(levelThreshold(5)).toBe(800);
  });
});

describe('levelProgress', () => {
  it('0 XP é nível 1 sem progresso', () => {
    expect(levelProgress(0)).toEqual({ level: 1, totalXp: 0, currentThreshold: 0, nextThreshold: 100, progress: 0 });
  });

  it('atingir o limiar exato sobe de nível com progresso zero', () => {
    expect(levelProgress(100)).toEqual({ level: 2, totalXp: 100, currentThreshold: 100, nextThreshold: 282, progress: 0 });
  });

  it('um XP abaixo do limiar ainda é o nível anterior', () => {
    expect(levelProgress(281).level).toBe(2);
  });

  it('mostra o progresso proporcional até o próximo nível', () => {
    const p = levelProgress(191);
    expect(p.level).toBe(2);
    expect(p.currentThreshold).toBe(100);
    expect(p.nextThreshold).toBe(282);
    expect(p.progress).toBeCloseTo(91 / 182);
  });

  it('o nível depende só do XP total, então não cai sem novos lançamentos', () => {
    expect(levelProgress(600)).toEqual(levelProgress(600));
    expect(levelProgress(600).level).toBe(4);
  });
});

describe('weeklyAdherencePercent', () => {
  it('sem nada planejado devolve null', () => {
    expect(weeklyAdherencePercent({ plannedTrainings: 0, completedTrainings: 0, focusGoals: [] })).toBeNull();
  });

  it('conta treinos planejados cumpridos e metas de foco atingidas', () => {
    expect(
      weeklyAdherencePercent({
        plannedTrainings: 3,
        completedTrainings: 2,
        focusGoals: [{ weeklyTargetSeconds: 3600, validSeconds: 3600 }],
      }),
    ).toBe(75);
  });

  it('treinos extras além do planejado não passam de 100%', () => {
    expect(weeklyAdherencePercent({ plannedTrainings: 2, completedTrainings: 5, focusGoals: [] })).toBe(100);
  });

  it('meta de foco abaixo do alvo não conta como cumprida', () => {
    expect(
      weeklyAdherencePercent({
        plannedTrainings: 0,
        completedTrainings: 0,
        focusGoals: [
          { weeklyTargetSeconds: 3600, validSeconds: 3599 },
          { weeklyTargetSeconds: 1800, validSeconds: 2000 },
        ],
      }),
    ).toBe(50);
  });

  it('treino feito em dia de descanso não cria plano (só conta o planejado)', () => {
    expect(weeklyAdherencePercent({ plannedTrainings: 0, completedTrainings: 1, focusGoals: [] })).toBeNull();
  });
});
