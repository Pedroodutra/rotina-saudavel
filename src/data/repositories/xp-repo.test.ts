import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, trainingRewardKey, type XpEntry } from '../../domain/xp';
import { RotinaDB } from '../db';
import { XpRepository } from './xp-repo';

const HOJE = '2026-12-16';
const ONTEM = '2026-12-15';
const AGORA = '2026-12-16T10:00:00.000Z';
const DEPOIS = '2026-12-16T11:00:00.000Z';

let contadorBanco = 0;
let db: RotinaDB;
let repo: XpRepository;

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  db = new RotinaDB(`teste-xp-${contadorBanco}`);
  repo = new XpRepository(db);
});

afterEach(() => {
  db.close();
});

type AwardInput = Parameters<XpRepository['award']>[0];

function premioTreino(occurrenceKey: string, overrides: Partial<AwardInput> = {}): AwardInput {
  return {
    rewardKey: trainingRewardKey(occurrenceKey),
    module: 'training',
    activityRefId: 'plano-abc',
    sourceRef: `sessao-${occurrenceKey}`,
    localDate: HOJE,
    xpAmount: TRAINING_COMPLETED_XP,
    ruleId: XP_RULES_VERSION,
    ...overrides,
  };
}

function premioFoco(sessionId: string, xpAmount: number, overrides: Partial<AwardInput> = {}): AwardInput {
  return {
    rewardKey: `focus:session:${sessionId}`,
    module: 'focus',
    activityRefId: 'plano-leitura',
    sourceRef: sessionId,
    localDate: HOJE,
    xpAmount,
    ruleId: XP_RULES_VERSION,
    ...overrides,
  };
}

async function premiadoObrigatorio(input: AwardInput): Promise<XpEntry> {
  const entry = await repo.award(input, AGORA);
  if (!entry) throw new Error('esperava um award gravado');
  return entry;
}

describe('XpRepository — award', () => {
  it('award grava um lançamento do tipo award com awardKey igual à rewardKey', async () => {
    const entry = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    expect(await db.xpLedger.get(entry.id)).toMatchObject({
      entryType: 'award',
      rewardKey: 'training:occ:plano-abc:1',
      awardKey: 'training:occ:plano-abc:1',
      xpAmount: 40,
      module: 'training',
      ruleId: XP_RULES_VERSION,
      createdAtUtc: AGORA,
    });
  });

  it('award não grava reversesId num award', async () => {
    const entry = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    expect((await db.xpLedger.get(entry.id))?.reversesId).toBeUndefined();
  });

  it('award repetido para a mesma rewardKey devolve null e não grava um segundo lançamento', async () => {
    await premiadoObrigatorio(premioTreino('plano-abc:1'));
    expect(await repo.award(premioTreino('plano-abc:1'), DEPOIS)).toBeNull();
    expect(await db.xpLedger.count()).toBe(1);
  });

  it('dois awards simultâneos para a mesma rewardKey gravam só um', async () => {
    await Promise.allSettled([repo.award(premioTreino('plano-abc:1'), AGORA), repo.award(premioTreino('plano-abc:1'), AGORA)]);
    expect(await db.xpLedger.where('awardKey').equals('training:occ:plano-abc:1').count()).toBe(1);
  });

  it('award com xpAmount zero devolve null e não grava nada', async () => {
    expect(await repo.award(premioFoco('f1', 0), AGORA)).toBeNull();
    expect(await db.xpLedger.count()).toBe(0);
  });

  it('o índice &awardKey dá ConstraintError ao gravar direto um segundo award da mesma rewardKey', async () => {
    const entry = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await expect(db.xpLedger.add({ ...entry, id: 'outro-id' })).rejects.toMatchObject({ name: 'ConstraintError' });
  });
});

describe('XpRepository — reverse', () => {
  it('reverse lança um estorno de exatamente −award apontando para o award', async () => {
    const award = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    const estorno = await repo.reverse(award.rewardKey, DEPOIS);
    expect(estorno).toMatchObject({ entryType: 'reversal', reversesId: award.id, xpAmount: -40, createdAtUtc: DEPOIS });
    expect(estorno?.awardKey).toBeUndefined();
  });

  it('reverse grava o estorno no ledger sem apagar o award (só acrescenta)', async () => {
    const award = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await repo.reverse(award.rewardKey, DEPOIS);
    const tipos = (await db.xpLedger.toArray()).map((e) => e.entryType).sort();
    expect(tipos).toEqual(['award', 'reversal']);
  });

  it('reverse repetido devolve null e não cria um segundo estorno', async () => {
    const award = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await repo.reverse(award.rewardKey, DEPOIS);
    expect(await repo.reverse(award.rewardKey, DEPOIS)).toBeNull();
    expect(await db.xpLedger.where('reversesId').equals(award.id).count()).toBe(1);
  });

  it('reverse de rewardKey sem award devolve null e não grava nada', async () => {
    expect(await repo.reverse('training:occ:inexistente', DEPOIS)).toBeNull();
    expect(await db.xpLedger.count()).toBe(0);
  });

  it('o índice &reversesId dá ConstraintError ao gravar direto um segundo estorno do mesmo award', async () => {
    const award = await premiadoObrigatorio(premioTreino('plano-abc:1'));
    const estorno = await repo.reverse(award.rewardKey, DEPOIS);
    if (!estorno) throw new Error('esperava um estorno');
    await expect(db.xpLedger.add({ ...estorno, id: 'outro-estorno' })).rejects.toMatchObject({ name: 'ConstraintError' });
  });
});

describe('XpRepository — netFor', () => {
  it('netFor soma os awards da atividade no dia', async () => {
    await premiadoObrigatorio(premioFoco('f1', 3));
    await premiadoObrigatorio(premioFoco('f2', 4));
    expect(await repo.netFor('focus', 'plano-leitura', HOJE)).toBe(7);
  });

  it('netFor desconta os estornos', async () => {
    await premiadoObrigatorio(premioFoco('f1', 3));
    await premiadoObrigatorio(premioFoco('f2', 4));
    await repo.reverse('focus:session:f1', DEPOIS);
    expect(await repo.netFor('focus', 'plano-leitura', HOJE)).toBe(4);
  });

  it('netFor ignora outros dias, outras atividades e outros módulos', async () => {
    await premiadoObrigatorio(premioFoco('f1', 3));
    await premiadoObrigatorio(premioFoco('f2', 5, { localDate: ONTEM }));
    await premiadoObrigatorio(premioFoco('f3', 6, { activityRefId: 'plano-estudo' }));
    await premiadoObrigatorio(premioTreino('plano-leitura:1', { activityRefId: 'plano-leitura' }));
    expect(await repo.netFor('focus', 'plano-leitura', HOJE)).toBe(3);
  });

  it('netFor sem lançamentos é 0', async () => {
    expect(await repo.netFor('focus', 'plano-leitura', HOJE)).toBe(0);
  });
});

describe('XpRepository — summary', () => {
  it('summary de um ledger vazio é nível 1 com 0 XP', async () => {
    const { level } = await repo.summary(HOJE);
    expect(level).toMatchObject({ level: 1, totalXp: 0, currentThreshold: 0, nextThreshold: 100 });
  });

  it('summary soma todo o ledger (treino + foco) no XP total', async () => {
    await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await premiadoObrigatorio(premioTreino('plano-abc:2'));
    await premiadoObrigatorio(premioFoco('f1', 12, { localDate: ONTEM }));
    expect((await repo.summary(HOJE)).level.totalXp).toBe(92);
  });

  it('summary calcula o nível pelo limiar: 120 XP = nível 2, próximo em 282', async () => {
    await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await premiadoObrigatorio(premioTreino('plano-abc:2'));
    await premiadoObrigatorio(premioTreino('plano-abc:3'));
    expect((await repo.summary(HOJE)).level).toMatchObject({ level: 2, totalXp: 120, currentThreshold: 100, nextThreshold: 282 });
  });

  it('summary desconta os estornos do XP total', async () => {
    await premiadoObrigatorio(premioTreino('plano-abc:1'));
    await premiadoObrigatorio(premioTreino('plano-abc:2'));
    await repo.reverse(trainingRewardKey('plano-abc:1'), DEPOIS);
    expect((await repo.summary(HOJE)).level.totalXp).toBe(40);
  });

  it('summary sem nada planejado devolve o percentual semanal null', async () => {
    expect((await repo.summary(HOJE)).weeklyAdherencePercent).toBeNull();
  });
});
