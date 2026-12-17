import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { XP_RULES_VERSION, focusRewardKey, type XpEntry } from '../../domain/xp';
import { RotinaDB } from '../db';
import { FocusRepository } from './focus-repo';
import { XpRepository } from './xp-repo';

/**
 * T-106 (H11/H13): repositório do Foco. Planos com revisão e arquivamento, um
 * cronômetro aberto por vez (`&openSlot`), pausas persistidas, recuperação de
 * sessão vencida, XP com teto diário na mesma transação do encerramento e
 * estorno ao excluir a sessão premiada.
 */

const FUSO = 'America/Sao_Paulo'; // UTC−3: 13:00Z = 10:00 local, mesmo dia.
const HOJE: LocalDate = '2026-12-16'; // quarta-feira; semana de 14 (seg) a 20 (dom)
const MIN = 60;

/** Instante `minutos` depois das 13:00Z do dia `dia`. */
function em(minutos: number, dia: LocalDate = HOJE): IsoUtc {
  return new Date(Date.parse(`${dia}T13:00:00.000Z`) + minutos * 60_000).toISOString();
}

let contadorBanco = 0;
let nomeBanco: string;
let db: RotinaDB;
let repo: FocusRepository;

function abrirRepo(): void {
  db = new RotinaDB(nomeBanco);
  repo = new FocusRepository(db, new XpRepository(db));
}

beforeEach(() => {
  Dexie.dependencies.indexedDB = new IDBFactory();
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  contadorBanco += 1;
  nomeBanco = `teste-foco-${contadorBanco}`;
  abrirRepo();
});

afterEach(() => {
  db.close();
});

/**
 * Entrada de `savePlan`: sem `id` cria, com `id` edita. O stub declara
 * `Omit<FocusPlan, …> & { id?: string }`, que na prática exige `id` (o `Omit`
 * mantém `id` obrigatório); o contrato pretendido é `id` opcional — daí o cast.
 */
type PlanInput = Omit<FocusPlan, 'id' | 'revision' | 'createdAtUtc' | 'updatedAtUtc'> & { id?: string };

function salvarPlano(input: PlanInput, nowUtc: IsoUtc): Promise<FocusPlan> {
  return repo.savePlan(input as Parameters<FocusRepository['savePlan']>[0], nowUtc);
}

function planoLeitura(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Leitura',
    targetDurationSeconds: 60 * MIN,
    weekdays: [1, 3, 5],
    weeklyTargetSeconds: 120 * MIN,
    ...overrides,
  };
}

async function novoPlano(overrides: Partial<PlanInput> = {}): Promise<FocusPlan> {
  return salvarPlano(planoLeitura(overrides), em(-60));
}

/** Inicia em `inicio` e encerra normalmente `duracaoMin` minutos depois. */
async function sessaoConcluida(planId: string, inicio: IsoUtc, duracaoMin: number): Promise<FocusSession> {
  const s = await repo.start(planId, inicio, FUSO);
  return repo.finish(s.id, new Date(Date.parse(inicio) + duracaoMin * 60_000).toISOString());
}

async function ledgerFoco(): Promise<XpEntry[]> {
  // Ordem cronológica: o id é um UUID aleatório, então a ordem da chave primária não diz nada.
  const entries = await db.xpLedger.filter((e) => e.module === 'focus').toArray();
  return entries.sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc));
}

function soma(entries: readonly XpEntry[]): number {
  return entries.reduce((s, e) => s + e.xpAmount, 0);
}

function injetarFalhaNoLedger(): () => void {
  const falha = () => {
    throw new Error('falha injetada no ledger');
  };
  db.xpLedger.hook('creating', falha);
  return () => db.xpLedger.hook('creating').unsubscribe(falha);
}

// ---------------------------------------------------------------------------

describe('FocusRepository — planos', () => {
  it('savePlan de um plano novo gera id, revisão 1 e as datas de criação/atualização', async () => {
    const plano = await salvarPlano(planoLeitura(), em(0));
    expect(plano.id).toEqual(expect.any(String));
    expect(plano.id).not.toBe('');
    expect(plano).toMatchObject({ name: 'Leitura', revision: 1, createdAtUtc: em(0), updatedAtUtc: em(0) });
  });

  it('o plano salvo é persistido na tabela focusPlans', async () => {
    const plano = await novoPlano();
    expect(await db.focusPlans.get(plano.id)).toMatchObject({ name: 'Leitura', targetDurationSeconds: 60 * MIN });
  });

  it('listPlans devolve os planos salvos', async () => {
    const a = await novoPlano({ name: 'Leitura' });
    const b = await novoPlano({ name: 'Piano' });
    const ids = (await repo.listPlans()).map((p) => p.id);
    expect(ids.sort()).toEqual([a.id, b.id].sort());
  });

  it('editar um plano (mesmo id) sobe a revisão, preserva a criação e atualiza updatedAtUtc', async () => {
    const plano = await novoPlano();
    const editado = await salvarPlano({ ...planoLeitura({ name: 'Leitura técnica' }), id: plano.id }, em(30));
    expect(editado).toMatchObject({
      id: plano.id,
      name: 'Leitura técnica',
      revision: 2,
      createdAtUtc: plano.createdAtUtc,
      updatedAtUtc: em(30),
    });
    expect(await db.focusPlans.count()).toBe(1);
  });

  it('savePlan com nome vazio rejeita e não grava nada', async () => {
    await expect(salvarPlano(planoLeitura({ name: '   ' }), em(0))).rejects.toThrow();
    expect(await db.focusPlans.count()).toBe(0);
  });

  it('savePlan com duração-alvo zero rejeita', async () => {
    await expect(salvarPlano(planoLeitura({ targetDurationSeconds: 0 }), em(0))).rejects.toThrow();
  });

  it('renomear o plano não altera o snapshot das sessões já gravadas', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 10);
    await salvarPlano({ ...planoLeitura({ name: 'Outro nome', targetDurationSeconds: 30 * MIN }), id: plano.id }, em(20));
    expect(await db.focusSessions.get(s.id)).toMatchObject({
      activityNameSnapshot: 'Leitura',
      targetDurationSecondsSnapshot: 60 * MIN,
      planRevisionSnapshot: 1,
    });
  });
});

describe('FocusRepository — arquivar plano', () => {
  it('archivePlan grava archivedAt e esconde o plano de listPlans()', async () => {
    const plano = await novoPlano();
    await repo.archivePlan(plano.id, em(5));
    expect((await db.focusPlans.get(plano.id))?.archivedAt).toBe(em(5));
    expect((await repo.listPlans()).map((p) => p.id)).not.toContain(plano.id);
  });

  it('listPlans(true) inclui o plano arquivado', async () => {
    const plano = await novoPlano();
    await repo.archivePlan(plano.id, em(5));
    expect((await repo.listPlans(true)).map((p) => p.id)).toContain(plano.id);
  });

  it('arquivar não apaga as sessões do plano', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 10);
    await repo.archivePlan(plano.id, em(20));
    expect((await repo.sessionsBetween(HOJE, HOJE)).map((x) => x.id)).toEqual([s.id]);
  });

  it('arquivar não estorna o XP já ganho', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 10);
    await repo.archivePlan(plano.id, em(20));
    expect(soma(await ledgerFoco())).toBe(2);
  });
});

describe('FocusRepository — iniciar (um cronômetro por vez)', () => {
  it('start cria uma sessão ativa com os snapshots do plano, a data local e o fuso', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    expect(s).toMatchObject({
      planId: plano.id,
      activityNameSnapshot: 'Leitura',
      targetDurationSecondsSnapshot: 60 * MIN,
      planRevisionSnapshot: 1,
      startedAtUtc: em(0),
      status: 'active',
      pauses: [],
      localDate: HOJE,
      timeZoneId: FUSO,
    });
  });

  it('a sessão aberta é persistida com openSlot = "open"', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    expect((await db.focusSessions.get(s.id))?.openSlot).toBe('open');
  });

  it('getOpenSession devolve a sessão aberta', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    expect((await repo.getOpenSession())?.id).toBe(s.id);
  });

  it('getOpenSession devolve undefined sem sessão aberta', async () => {
    await novoPlano();
    expect(await repo.getOpenSession()).toBeUndefined();
  });

  it('start com uma sessão ativa rejeita e não cria outra', async () => {
    const a = await novoPlano({ name: 'Leitura' });
    const b = await novoPlano({ name: 'Piano' });
    await repo.start(a.id, em(0), FUSO);
    await expect(repo.start(b.id, em(1), FUSO)).rejects.toThrow();
    expect(await db.focusSessions.count()).toBe(1);
  });

  it('start com uma sessão pausada também rejeita', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(5));
    await expect(repo.start(plano.id, em(6), FUSO)).rejects.toThrow();
    expect(await db.focusSessions.count()).toBe(1);
  });

  it('dois starts simultâneos gravam uma só sessão aberta (rede de segurança &openSlot)', async () => {
    const a = await novoPlano({ name: 'Leitura' });
    const b = await novoPlano({ name: 'Piano' });
    const resultados = await Promise.allSettled([repo.start(a.id, em(0), FUSO), repo.start(b.id, em(0), FUSO)]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await db.focusSessions.count()).toBe(1);
  });

  it('start rejeita se já existe um registro aberto gravado fora do repositório', async () => {
    const plano = await novoPlano();
    await db.focusSessions.add({
      id: 'gravada-por-fora',
      planId: plano.id,
      activityNameSnapshot: plano.name,
      targetDurationSecondsSnapshot: plano.targetDurationSeconds,
      planRevisionSnapshot: plano.revision,
      startedAtUtc: em(0),
      status: 'active',
      pauses: [],
      localDate: HOJE,
      timeZoneId: FUSO,
      openSlot: 'open',
    });
    await expect(repo.start(plano.id, em(1), FUSO)).rejects.toThrow();
    expect(await db.focusSessions.count()).toBe(1);
  });

  it('start com plano inexistente rejeita', async () => {
    await expect(repo.start('nao-existe', em(0), FUSO)).rejects.toThrow();
    expect(await db.focusSessions.count()).toBe(0);
  });

  it('depois de concluir, o openSlot é removido e é possível iniciar outra sessão', async () => {
    const plano = await novoPlano();
    const s1 = await sessaoConcluida(plano.id, em(0), 10);
    expect((await db.focusSessions.get(s1.id))?.openSlot).toBeUndefined();
    const s2 = await sessaoConcluida(plano.id, em(20), 10);
    expect((await db.focusSessions.get(s2.id))?.openSlot).toBeUndefined();
    expect(await db.focusSessions.where('status').equals('completed').count()).toBe(2);
  });
});

describe('FocusRepository — pausa e retomada persistidas', () => {
  it('pause grava status paused e a pausa aberta', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const pausada = await repo.pause(s.id, em(10));
    expect(pausada).toMatchObject({ status: 'paused', pauses: [{ startedAtUtc: em(10) }] });
    expect(await db.focusSessions.get(s.id)).toMatchObject({ status: 'paused', pauses: [{ startedAtUtc: em(10) }] });
  });

  it('a sessão pausada continua com openSlot = "open"', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    expect((await db.focusSessions.get(s.id))?.openSlot).toBe('open');
  });

  it('resume fecha a pausa e volta a active', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    const retomada = await repo.resume(s.id, em(15));
    expect(retomada).toMatchObject({ status: 'active', pauses: [{ startedAtUtc: em(10), endedAtUtc: em(15) }] });
  });

  it('recarregar o repositório (reabrir o banco) mantém a sessão pausada com a pausa', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    db.close();
    abrirRepo();
    expect(await repo.getOpenSession()).toMatchObject({ id: s.id, status: 'paused', pauses: [{ startedAtUtc: em(10) }] });
  });

  it('recarregar depois de retomar mantém a pausa encerrada', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    await repo.resume(s.id, em(15));
    db.close();
    abrirRepo();
    expect(await repo.getOpenSession()).toMatchObject({
      id: s.id,
      status: 'active',
      pauses: [{ startedAtUtc: em(10), endedAtUtc: em(15) }],
    });
  });

  it('pausar uma sessão já pausada rejeita', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    await expect(repo.pause(s.id, em(11))).rejects.toThrow();
  });

  it('retomar uma sessão ativa rejeita', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await expect(repo.resume(s.id, em(5))).rejects.toThrow();
  });

  it('pausar uma sessão inexistente rejeita', async () => {
    await expect(repo.pause('nao-existe', em(0))).rejects.toThrow();
  });
});

describe('FocusRepository — concluir (estado, fim, tempo válido e XP numa transação)', () => {
  it('finish grava status completed, fim, origem normal e validSeconds', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const concluida = await repo.finish(s.id, em(25));
    const esperado = { status: 'completed', endedAtUtc: em(25), endConfirmationSource: 'normal', validSeconds: 25 * MIN };
    expect(concluida).toMatchObject(esperado);
    expect(await db.focusSessions.get(s.id)).toMatchObject(esperado);
  });

  it('validSeconds desconta as pausas', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    await repo.resume(s.id, em(20));
    const concluida = await repo.finish(s.id, em(30));
    expect(concluida.validSeconds).toBe(20 * MIN);
  });

  it('concluir pausada fecha a pausa no fim', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(10));
    const concluida = await repo.finish(s.id, em(30));
    expect(concluida.pauses).toEqual([{ startedAtUtc: em(10), endedAtUtc: em(30) }]);
    expect(concluida.validSeconds).toBe(10 * MIN);
  });

  it('concluir lança um award de 1 XP por bloco de 5 min com rewardKey focus:session:<id>', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 27); // 27 min ⇒ 5 blocos
    const ledger = await ledgerFoco();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      entryType: 'award',
      rewardKey: focusRewardKey(s.id),
      awardKey: focusRewardKey(s.id),
      module: 'focus',
      activityRefId: plano.id,
      sourceRef: s.id,
      localDate: HOJE,
      xpAmount: 5,
      ruleId: XP_RULES_VERSION,
    });
  });

  it('sessão com menos de 5 min válidos não lança XP', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 4);
    expect(await ledgerFoco()).toHaveLength(0);
  });

  it('o XP da sessão é limitado à duração-alvo do snapshot', async () => {
    const plano = await novoPlano({ targetDurationSeconds: 25 * MIN });
    await sessaoConcluida(plano.id, em(0), 40); // só 25 min contam ⇒ 5 XP
    expect(soma(await ledgerFoco())).toBe(5);
  });

  it('o tempo pausado não conta para o XP', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.pause(s.id, em(5));
    await repo.resume(s.id, em(25));
    await repo.finish(s.id, em(30)); // 10 min válidos ⇒ 2 XP
    expect(soma(await ledgerFoco())).toBe(2);
  });

  it('sessão de 90 min num plano de 120 min fica no teto diário de 12 XP', async () => {
    const plano = await novoPlano({ targetDurationSeconds: 120 * MIN });
    await sessaoConcluida(plano.id, em(0), 90);
    expect(soma(await ledgerFoco())).toBe(12);
  });

  it('concluir uma sessão já concluída rejeita e não duplica o XP', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 10);
    await expect(repo.finish(s.id, em(20))).rejects.toThrow();
    expect(await ledgerFoco()).toHaveLength(1);
  });

  it('se gravar o XP falhar, finish rejeita', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const remover = injetarFalhaNoLedger();
    await expect(repo.finish(s.id, em(20))).rejects.toThrow();
    remover();
  });

  it('se gravar o XP falhar, a sessão continua aberta (ativa, sem fim, com openSlot)', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const remover = injetarFalhaNoLedger();
    await repo.finish(s.id, em(20)).catch(() => undefined);
    remover();
    const gravada = await db.focusSessions.get(s.id);
    expect(gravada).toMatchObject({ status: 'active', openSlot: 'open' });
    expect(gravada?.endedAtUtc).toBeUndefined();
    expect(gravada?.validSeconds).toBeUndefined();
  });

  it('depois de uma falha no XP, concluir de novo funciona e lança um só award', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const remover = injetarFalhaNoLedger();
    await repo.finish(s.id, em(20)).catch(() => undefined);
    remover();
    await repo.finish(s.id, em(20));
    expect(await ledgerFoco()).toHaveLength(1);
    expect(soma(await ledgerFoco())).toBe(4);
  });
});

describe('FocusRepository — teto diário de XP (12 XP por atividade por dia)', () => {
  it('duas sessões no mesmo dia somam os segundos antes de dividir por 300', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 7); // 7 min ⇒ 1 XP
    await sessaoConcluida(plano.id, em(10), 8); // 15 min no dia ⇒ 3 XP ⇒ +2
    expect((await ledgerFoco()).map((e) => e.xpAmount)).toEqual([1, 2]);
  });

  it('a segunda sessão do dia só recebe o que falta até 12 XP', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 50); // 10 XP
    await sessaoConcluida(plano.id, em(60), 30); // 80 min ⇒ teto 12 ⇒ +2
    expect((await ledgerFoco()).map((e) => e.xpAmount)).toEqual([10, 2]);
  });

  it('depois de atingir o teto, nova sessão no dia não lança award (delta nunca negativo)', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 60); // 12 XP
    await sessaoConcluida(plano.id, em(70), 30);
    const ledger = await ledgerFoco();
    expect(ledger).toHaveLength(1);
    expect(ledger.every((e) => e.xpAmount > 0)).toBe(true);
    expect(soma(ledger)).toBe(12);
  });

  it('o teto é por atividade: outro plano no mesmo dia tem o seu próprio teto', async () => {
    const leitura = await novoPlano({ name: 'Leitura' });
    const piano = await novoPlano({ name: 'Piano' });
    await sessaoConcluida(leitura.id, em(0), 60);
    await sessaoConcluida(piano.id, em(70), 60);
    const ledger = await ledgerFoco();
    expect(soma(ledger.filter((e) => e.activityRefId === leitura.id))).toBe(12);
    expect(soma(ledger.filter((e) => e.activityRefId === piano.id))).toBe(12);
  });

  it('o teto é por dia: no dia seguinte a atividade volta a ganhar XP', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0), 60);
    await sessaoConcluida(plano.id, em(0, '2026-12-17'), 60);
    const porDia = await ledgerFoco();
    expect(soma(porDia.filter((e) => e.localDate === HOJE))).toBe(12);
    expect(soma(porDia.filter((e) => e.localDate === '2026-12-17'))).toBe(12);
  });

  it('o teto diário de cada sessão é limitado à duração-alvo antes de somar', async () => {
    const plano = await novoPlano({ targetDurationSeconds: 20 * MIN });
    await sessaoConcluida(plano.id, em(0), 30); // conta 20 min ⇒ 4 XP
    await sessaoConcluida(plano.id, em(40), 30); // conta 20 min ⇒ 40 min no dia ⇒ 8 ⇒ +4
    expect((await ledgerFoco()).map((e) => e.xpAmount)).toEqual([4, 4]);
  });

  it('sessões descartadas não entram na soma do dia', async () => {
    const plano = await novoPlano();
    const d = await repo.start(plano.id, em(0), FUSO);
    await repo.discard(d.id, em(50));
    await sessaoConcluida(plano.id, em(60), 10);
    expect(soma(await ledgerFoco())).toBe(2);
  });
});

describe('FocusRepository — descartar', () => {
  it('discard grava status discarded, fim e origem discarded, sem validSeconds', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    const descartada = await repo.discard(s.id, em(10));
    expect(descartada).toMatchObject({ status: 'discarded', endedAtUtc: em(10), endConfirmationSource: 'discarded' });
    expect(await db.focusSessions.get(s.id)).toMatchObject({ status: 'discarded', endConfirmationSource: 'discarded' });
  });

  it('descartar não lança XP e libera o cronômetro', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.discard(s.id, em(30));
    expect(await ledgerFoco()).toHaveLength(0);
    expect((await db.focusSessions.get(s.id))?.openSlot).toBeUndefined();
    expect(await repo.getOpenSession()).toBeUndefined();
    await expect(repo.start(plano.id, em(31), FUSO)).resolves.toMatchObject({ status: 'active' });
  });
});

describe('FocusRepository — recuperação de sessão vencida', () => {
  /** Plano de 25 min; sessão iniciada em em(0) e reaberta em em(90) (vencida). */
  async function sessaoVencida(): Promise<{ plano: FocusPlan; sessao: FocusSession }> {
    const plano = await novoPlano({ targetDurationSeconds: 25 * MIN });
    const sessao = await repo.start(plano.id, em(0), FUSO);
    return { plano, sessao };
  }

  it('até o horário-alvo: conclui no alvo com origem expired_target e validSeconds = alvo', async () => {
    const { sessao } = await sessaoVencida();
    const r = await repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90));
    const esperado = {
      status: 'completed',
      endedAtUtc: em(25),
      endConfirmationSource: 'expired_target',
      validSeconds: 25 * MIN,
    };
    expect(r).toMatchObject(esperado);
    expect(await db.focusSessions.get(sessao.id)).toMatchObject(esperado);
  });

  it('até o horário-alvo considera as pausas já encerradas', async () => {
    const { sessao } = await sessaoVencida();
    await repo.pause(sessao.id, em(5));
    await repo.resume(sessao.id, em(15)); // alvo empurrado para em(35)
    const r = await repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90));
    expect(r).toMatchObject({ endedAtUtc: em(35), validSeconds: 25 * MIN });
  });

  it('até o horário-alvo lança o XP da sessão', async () => {
    const { sessao } = await sessaoVencida();
    await repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90));
    const ledger = await ledgerFoco();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ rewardKey: focusRewardKey(sessao.id), xpAmount: 5 });
  });

  it('fim manual: conclui no horário escolhido com origem expired_manual', async () => {
    const { sessao } = await sessaoVencida();
    const r = await repo.resolveExpired(sessao.id, { kind: 'manual_end', endedAtUtc: em(20) }, em(90));
    expect(r).toMatchObject({
      status: 'completed',
      endedAtUtc: em(20),
      endConfirmationSource: 'expired_manual',
      validSeconds: 20 * MIN,
    });
    expect((await db.focusSessions.get(sessao.id))?.endConfirmationSource).toBe('expired_manual');
  });

  it('fim manual lança XP pelo tempo válido até o fim escolhido', async () => {
    const { sessao } = await sessaoVencida();
    await repo.resolveExpired(sessao.id, { kind: 'manual_end', endedAtUtc: em(20) }, em(90));
    expect(soma(await ledgerFoco())).toBe(4);
  });

  it('fim manual depois de agora rejeita e mantém a sessão aberta', async () => {
    const { sessao } = await sessaoVencida();
    await expect(
      repo.resolveExpired(sessao.id, { kind: 'manual_end', endedAtUtc: em(100) }, em(90)),
    ).rejects.toThrow();
    expect(await db.focusSessions.get(sessao.id)).toMatchObject({ status: 'active', openSlot: 'open' });
  });

  it('fim manual antes do início rejeita', async () => {
    const { sessao } = await sessaoVencida();
    await expect(
      repo.resolveExpired(sessao.id, { kind: 'manual_end', endedAtUtc: em(-5) }, em(90)),
    ).rejects.toThrow();
  });

  it('descartar: grava discarded com origem discarded e não lança XP', async () => {
    const { sessao } = await sessaoVencida();
    const r = await repo.resolveExpired(sessao.id, { kind: 'discard' }, em(90));
    expect(r).toMatchObject({ status: 'discarded', endConfirmationSource: 'discarded' });
    expect(await db.focusSessions.get(sessao.id)).toMatchObject({ status: 'discarded' });
    expect(await ledgerFoco()).toHaveLength(0);
  });

  it('qualquer escolha libera o cronômetro (openSlot removido)', async () => {
    const { sessao } = await sessaoVencida();
    await repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90));
    expect((await db.focusSessions.get(sessao.id))?.openSlot).toBeUndefined();
    expect(await repo.getOpenSession()).toBeUndefined();
  });

  it('recusa quando a sessão não está vencida e não altera nada', async () => {
    const { sessao } = await sessaoVencida();
    await expect(repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(10))).rejects.toThrow();
    expect(await db.focusSessions.get(sessao.id)).toMatchObject({ status: 'active', openSlot: 'open' });
    expect(await ledgerFoco()).toHaveLength(0);
  });

  it('recusa descartar pela recuperação quando não vencida (use discard)', async () => {
    const { sessao } = await sessaoVencida();
    await expect(repo.resolveExpired(sessao.id, { kind: 'discard' }, em(10))).rejects.toThrow();
    expect((await db.focusSessions.get(sessao.id))?.status).toBe('active');
  });

  it('recusa quando a sessão está pausada (não vence pausada)', async () => {
    const { sessao } = await sessaoVencida();
    await repo.pause(sessao.id, em(10));
    await expect(repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90))).rejects.toThrow();
    expect((await db.focusSessions.get(sessao.id))?.status).toBe('paused');
  });

  it('se gravar o XP falhar na recuperação, a sessão continua aberta', async () => {
    const { sessao } = await sessaoVencida();
    const remover = injetarFalhaNoLedger();
    await repo.resolveExpired(sessao.id, { kind: 'until_target' }, em(90)).catch(() => undefined);
    remover();
    expect(await db.focusSessions.get(sessao.id)).toMatchObject({ status: 'active', openSlot: 'open' });
  });
});

describe('FocusRepository — excluir sessão (estorno)', () => {
  it('excluir a sessão premiada remove a sessão', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 30);
    await repo.deleteSession(s.id, em(40));
    expect(await db.focusSessions.get(s.id)).toBeUndefined();
  });

  it('excluir a sessão premiada lança um estorno igual a −award, apontando para o award', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 30); // 6 XP
    const award = await db.xpLedger.where('awardKey').equals(focusRewardKey(s.id)).first();
    await repo.deleteSession(s.id, em(40));
    const estornos = (await ledgerFoco()).filter((e) => e.entryType === 'reversal');
    expect(estornos).toHaveLength(1);
    expect(estornos[0]).toMatchObject({
      reversesId: award?.id,
      rewardKey: focusRewardKey(s.id),
      xpAmount: -6,
      localDate: HOJE,
      activityRefId: plano.id,
      createdAtUtc: em(40),
    });
  });

  it('o award original continua no livro-razão (só acrescenta)', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 30);
    await repo.deleteSession(s.id, em(40));
    expect((await ledgerFoco()).filter((e) => e.entryType === 'award')).toHaveLength(1);
    expect(soma(await ledgerFoco())).toBe(0);
  });

  it('excluir uma sessão sem XP (menos de 5 min) não lança estorno', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 3);
    await repo.deleteSession(s.id, em(10));
    expect(await db.focusSessions.get(s.id)).toBeUndefined();
    expect(await ledgerFoco()).toHaveLength(0);
  });

  it('excluir uma sessão descartada não lança estorno', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.discard(s.id, em(30));
    await repo.deleteSession(s.id, em(40));
    expect(await db.focusSessions.get(s.id)).toBeUndefined();
    expect(await ledgerFoco()).toHaveLength(0);
  });

  it('depois do estorno, o líquido do dia é recalculado: nova sessão volta a ganhar até o teto', async () => {
    const plano = await novoPlano();
    const a = await sessaoConcluida(plano.id, em(0), 30); // +6
    await sessaoConcluida(plano.id, em(40), 30); // 60 min ⇒ +6 (12)
    await repo.deleteSession(a.id, em(80)); // −6 ⇒ líquido 6
    await sessaoConcluida(plano.id, em(90), 30); // B + C = 60 min ⇒ 12 − 6 = +6
    const ledger = await ledgerFoco();
    expect(ledger.map((e) => e.xpAmount)).toEqual([6, 6, -6, 6]);
    expect(soma(ledger)).toBe(12);
  });

  it('a sessão excluída não conta mais na soma do dia', async () => {
    const plano = await novoPlano();
    const a = await sessaoConcluida(plano.id, em(0), 60); // 12
    await repo.deleteSession(a.id, em(70)); // líquido 0
    await sessaoConcluida(plano.id, em(80), 10); // só 10 min no dia ⇒ +2
    expect(soma(await ledgerFoco())).toBe(2);
  });

  it('se gravar o estorno falhar, a sessão não é excluída', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 30);
    const remover = injetarFalhaNoLedger();
    await expect(repo.deleteSession(s.id, em(40))).rejects.toThrow();
    remover();
    expect(await db.focusSessions.get(s.id)).toMatchObject({ status: 'completed' });
    expect(soma(await ledgerFoco())).toBe(6);
  });

  it('excluir uma sessão inexistente não lança estorno', async () => {
    await novoPlano();
    await repo.deleteSession('nao-existe', em(0)).catch(() => undefined);
    expect(await ledgerFoco()).toHaveLength(0);
  });
});

describe('FocusRepository — consultas e resumo semanal', () => {
  it('sessionsBetween devolve as sessões cujo dia local está no intervalo (inclusive)', async () => {
    const plano = await novoPlano();
    const antes = await sessaoConcluida(plano.id, em(0, '2026-12-13'), 10);
    const seg = await sessaoConcluida(plano.id, em(0, '2026-12-14'), 10);
    const dom = await sessaoConcluida(plano.id, em(0, '2026-12-20'), 10);
    const depois = await sessaoConcluida(plano.id, em(0, '2026-12-21'), 10);
    const ids = (await repo.sessionsBetween('2026-12-14', '2026-12-20')).map((s) => s.id);
    expect(ids.sort()).toEqual([seg.id, dom.id].sort());
    expect(ids).not.toContain(antes.id);
    expect(ids).not.toContain(depois.id);
  });

  it('o dia local vem do fuso: 01:00Z de 17/12 em São Paulo ainda é 16/12', async () => {
    const plano = await novoPlano();
    const s = await repo.start(plano.id, '2026-12-17T01:00:00.000Z', FUSO);
    expect(s.localDate).toBe(HOJE);
  });

  it('weekSummary soma o tempo válido da semana por plano, com a meta semanal', async () => {
    const leitura = await novoPlano({ name: 'Leitura', weeklyTargetSeconds: 120 * MIN });
    const { weeklyTargetSeconds: _semMeta, ...semMeta } = planoLeitura({ name: 'Piano' });
    const piano = await salvarPlano(semMeta, em(-60));
    await sessaoConcluida(leitura.id, em(0, '2026-12-14'), 30);
    await sessaoConcluida(leitura.id, em(0, '2026-12-20'), 20);
    await sessaoConcluida(piano.id, em(0, '2026-12-16'), 15);
    const resumo = await repo.weekSummary(HOJE);
    expect(resumo.find((r) => r.planId === leitura.id)).toEqual({
      planId: leitura.id,
      validSeconds: 50 * MIN,
      weeklyTargetSeconds: 120 * MIN,
    });
    expect(resumo.find((r) => r.planId === piano.id)).toEqual({ planId: piano.id, validSeconds: 15 * MIN });
  });

  it('weekSummary ignora sessões de outras semanas, descartadas e abertas', async () => {
    const plano = await novoPlano();
    await sessaoConcluida(plano.id, em(0, '2026-12-13'), 30); // semana anterior
    const d = await repo.start(plano.id, em(0, '2026-12-15'), FUSO);
    await repo.discard(d.id, em(40, '2026-12-15'));
    await sessaoConcluida(plano.id, em(0, '2026-12-16'), 10);
    await repo.start(plano.id, em(30, '2026-12-16'), FUSO); // aberta
    const resumo = await repo.weekSummary(HOJE);
    expect(resumo.find((r) => r.planId === plano.id)?.validSeconds).toBe(10 * MIN);
  });

  it('weekSummary lista plano sem sessões na semana com 0 s', async () => {
    const plano = await novoPlano();
    const resumo = await repo.weekSummary(HOJE);
    expect(resumo.find((r) => r.planId === plano.id)).toMatchObject({ planId: plano.id, validSeconds: 0 });
  });

  it('weekSummary não conta a sessão excluída', async () => {
    const plano = await novoPlano();
    const s = await sessaoConcluida(plano.id, em(0), 30);
    await sessaoConcluida(plano.id, em(40), 10);
    await repo.deleteSession(s.id, em(60));
    const resumo = await repo.weekSummary(HOJE);
    expect(resumo.find((r) => r.planId === plano.id)?.validSeconds).toBe(10 * MIN);
  });
});
