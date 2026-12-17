import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { XP_RULES_VERSION, focusRewardKey, type XpEntry } from '../../domain/xp';
import { RotinaDB } from '../db';
import { FocusRepository, focusRecalcKey } from './focus-repo';
import { XpRepository } from './xp-repo';

/**
 * Endurecimento do Foco: se `xp.award` devolver null quando era preciso gravar
 * (chave já usada), a operação lança e a transação desfaz tudo — nada de seguir
 * com o líquido errado.
 */

const FUSO = 'America/Sao_Paulo';
const HOJE: LocalDate = '2026-12-16';
const MIN = 60;

function em(minutos: number): IsoUtc {
  return new Date(Date.parse(`${HOJE}T13:00:00.000Z`) + minutos * 60_000).toISOString();
}

let contador = 0;
let db: RotinaDB;
let xp: XpRepository;
let repo: FocusRepository;

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contador += 1;
  db = new RotinaDB(`teste-foco-hard-${contador}`);
  xp = new XpRepository(db);
  repo = new FocusRepository(db, xp);
});

afterEach(() => {
  db.close();
});

async function novoPlano(): Promise<FocusPlan> {
  return repo.savePlan(
    { name: 'Leitura', targetDurationSeconds: 60 * MIN, weekdays: [1, 3, 5] } as Parameters<
      FocusRepository['savePlan']
    >[0],
    em(-60),
  );
}

async function concluida(planId: string, inicio: IsoUtc, duracaoMin: number): Promise<FocusSession> {
  const s = await repo.start(planId, inicio, FUSO);
  return repo.finish(s.id, new Date(Date.parse(inicio) + duracaoMin * 60_000).toISOString());
}

/** Award de outra atividade/dia com a chave dada: não mexe no líquido do plano, só ocupa a chave. */
async function ocuparChave(rewardKey: string): Promise<void> {
  const r = await xp.award(
    {
      rewardKey,
      module: 'focus',
      activityRefId: 'outro-plano',
      sourceRef: 'outra-coisa',
      localDate: '2026-12-01',
      xpAmount: 3,
      ruleId: XP_RULES_VERSION,
    },
    em(-30),
  );
  expect(r).not.toBeNull();
}

async function ledger(): Promise<XpEntry[]> {
  return db.xpLedger.toArray();
}

describe('FocusRepository — award que não grava vira rollback', () => {
  it('finish com a rewardKey já usada ⇒ rejeita; sessão e livro-razão intactos', async () => {
    const p = await novoPlano();
    const s = await repo.start(p.id, em(0), FUSO);
    await ocuparChave(focusRewardKey(s.id));
    const sessaoAntes = await db.focusSessions.get(s.id);
    const ledgerAntes = await ledger();

    await expect(repo.finish(s.id, em(30))).rejects.toThrow();

    expect(await db.focusSessions.get(s.id)).toEqual(sessaoAntes);
    expect(await ledger()).toEqual(ledgerAntes);
  });

  it('recálculo do delete com a chave focus:recalc já usada ⇒ rejeita; nada muda', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50); // 10
    await concluida(p.id, em(60), 30); // +2 ⇒ 12
    await ocuparChave(focusRecalcKey(a.id));
    const sessoesAntes = await db.focusSessions.toArray();
    const ledgerAntes = await ledger();

    await expect(repo.deleteSession(a.id, em(100))).rejects.toThrow();

    expect(await db.focusSessions.toArray()).toEqual(sessoesAntes);
    expect(await ledger()).toEqual(ledgerAntes);
  });

  it('sem colisão, finish e delete seguem lançando normalmente', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50);
    await concluida(p.id, em(60), 30);
    await repo.deleteSession(a.id, em(100));
    const liquido = (await ledger()).filter((e) => e.activityRefId === p.id).reduce((s, e) => s + e.xpAmount, 0);
    expect(liquido).toBe(6);
  });
});
