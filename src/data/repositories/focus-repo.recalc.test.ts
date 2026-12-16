import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { XP_RULES_VERSION, type XpEntry } from '../../domain/xp';
import { RotinaDB } from '../db';
import { FocusRepository } from './focus-repo';
import { XpRepository } from './xp-repo';

/**
 * Revisão T-106 (H13): excluir uma sessão recompõe o líquido do plano no dia para
 * `min(12, floor(Σ elegíveis restantes / 300))`, na mesma transação do delete.
 */

const FUSO = 'America/Sao_Paulo';
const HOJE: LocalDate = '2026-12-16';
const MIN = 60;

function em(minutos: number, dia: LocalDate = HOJE): IsoUtc {
  return new Date(Date.parse(`${dia}T13:00:00.000Z`) + minutos * 60_000).toISOString();
}

let contador = 0;
let db: RotinaDB;
let repo: FocusRepository;

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contador += 1;
  db = new RotinaDB(`teste-foco-recalc-${contador}`);
  repo = new FocusRepository(db, new XpRepository(db));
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

async function ledger(): Promise<XpEntry[]> {
  const entries = await db.xpLedger.filter((e) => e.module === 'focus').toArray();
  return entries.sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc));
}

async function liquido(): Promise<number> {
  return (await ledger()).reduce((s, e) => s + e.xpAmount, 0);
}

describe('FocusRepository.deleteSession — recálculo do dia (H13)', () => {
  it('A50 + B30, excluir A ⇒ líquido 6 (só B, 30 min)', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50); // 10
    await concluida(p.id, em(60), 30); // 80 min ⇒ 12 ⇒ +2
    expect(await liquido()).toBe(12);
    await repo.deleteSession(a.id, em(100));
    expect(await liquido()).toBe(6);
    const recalc = (await ledger()).find((e) => e.rewardKey === `focus:recalc:${a.id}`);
    expect(recalc).toMatchObject({
      entryType: 'award',
      xpAmount: 4,
      sourceRef: a.id,
      activityRefId: p.id,
      localDate: HOJE,
      ruleId: XP_RULES_VERSION,
      createdAtUtc: em(100),
    });
  });

  it('A60 + B30 (B sem XP pelo teto), excluir A ⇒ líquido 6', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 60); // 12
    await concluida(p.id, em(70), 30); // teto ⇒ 0
    await repo.deleteSession(a.id, em(110));
    expect(await liquido()).toBe(6);
  });

  it('A7 + B8, excluir A ⇒ líquido 1 (floor(8 min / 5 min))', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 7); // 1
    await concluida(p.id, em(10), 8); // 15 min ⇒ 3 ⇒ +2
    expect(await liquido()).toBe(3);
    await repo.deleteSession(a.id, em(30));
    expect(await liquido()).toBe(1);
    // Nenhum award fica estornado duas vezes.
    const reversals = (await ledger()).filter((e) => e.entryType === 'reversal').map((e) => e.reversesId);
    expect(new Set(reversals).size).toBe(reversals.length);
  });

  it('excluir as duas sessões em sequência ⇒ líquido 0', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50);
    const b = await concluida(p.id, em(60), 30);
    await repo.deleteSession(a.id, em(100));
    expect(await liquido()).toBe(6);
    await repo.deleteSession(b.id, em(110));
    expect(await liquido()).toBe(0);
  });

  it('excluir em sequência com uma sessão sobrando fica coerente com a que sobrou', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50); // 10
    const b = await concluida(p.id, em(60), 30); // +2
    await concluida(p.id, em(100), 20); // teto ⇒ 0
    await repo.deleteSession(a.id, em(130)); // B30 + C20 = 50 ⇒ 10
    expect(await liquido()).toBe(10);
    await repo.deleteSession(b.id, em(140)); // C20 ⇒ 4
    expect(await liquido()).toBe(4);
  });

  it('excluir de novo a mesma sessão não muda o livro-razão', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 7);
    await concluida(p.id, em(10), 8);
    await repo.deleteSession(a.id, em(30));
    const antes = await ledger();
    await repo.deleteSession(a.id, em(40));
    expect(await ledger()).toEqual(antes);
    expect(await liquido()).toBe(1);
  });

  it('falha injetada no xpLedger ⇒ rollback: sessão e livro-razão intactos', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50);
    await concluida(p.id, em(60), 30);
    const antes = await ledger();
    let chamadas = 0;
    // Deixa o estorno do award de A passar e falha no lançamento seguinte (recálculo).
    const falha = () => {
      chamadas += 1;
      if (chamadas > 1) throw new Error('falha injetada no ledger');
    };
    db.xpLedger.hook('creating', falha);
    await expect(repo.deleteSession(a.id, em(100))).rejects.toThrow();
    db.xpLedger.hook('creating').unsubscribe(falha);
    expect(chamadas).toBeGreaterThan(1);
    expect(await db.focusSessions.get(a.id)).toMatchObject({ status: 'completed' });
    expect(await ledger()).toEqual(antes);
    expect(await liquido()).toBe(12);
  });

  it('finish depois do recálculo continua respeitando o teto', async () => {
    const p = await novoPlano();
    const a = await concluida(p.id, em(0), 50);
    await concluida(p.id, em(60), 30);
    await repo.deleteSession(a.id, em(100)); // 6
    await concluida(p.id, em(110), 20); // B30 + C20 = 50 ⇒ 10 ⇒ +4
    expect(await liquido()).toBe(10);
    await concluida(p.id, em(140), 30); // 80 ⇒ 12 ⇒ +2
    expect(await liquido()).toBe(12);
  });

  it('o recálculo só toca o plano e o dia da sessão excluída', async () => {
    const p = await novoPlano();
    const q = await novoPlano();
    const a = await concluida(p.id, em(0), 50);
    await concluida(p.id, em(60), 30);
    await concluida(q.id, em(100), 30); // outro plano: 6
    await concluida(p.id, em(0, '2026-12-17'), 30); // outro dia: 6
    await repo.deleteSession(a.id, em(200));
    expect(await liquido()).toBe(6 + 6 + 6);
  });
});
