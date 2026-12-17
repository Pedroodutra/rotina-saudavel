import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { RotinaDB } from '../db';
import { FocusRepository, type FocusPlanInput } from './focus-repo';
import { XpRepository } from './xp-repo';

/**
 * T-106 volta 2 (revisão): resumo semanal com planos arquivados que têm
 * histórico na semana (H11) e `savePlan` preservando `archivedAt`/`createdAtUtc`.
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
  db = new RotinaDB(`teste-foco-revisao-${contador}`);
  repo = new FocusRepository(db, new XpRepository(db));
});

afterEach(() => {
  db.close();
});

function entrada(overrides: Partial<FocusPlanInput> = {}): FocusPlanInput {
  return { name: 'Leitura', targetDurationSeconds: 60 * MIN, weekdays: [1, 3, 5], ...overrides };
}

/** Simula um chamador (JS/cast) que manda campos fora do contrato. */
function comExtras(input: FocusPlanInput, extras: { [K in keyof FocusPlan]?: FocusPlan[K] | undefined }): FocusPlanInput {
  return { ...input, ...extras } as FocusPlanInput;
}

async function sessaoConcluida(planId: string, inicio: IsoUtc, duracaoMin: number): Promise<FocusSession> {
  const s = await repo.start(planId, inicio, FUSO);
  return repo.finish(s.id, new Date(Date.parse(inicio) + duracaoMin * 60_000).toISOString());
}

describe('weekSummary — planos arquivados (H11)', () => {
  it('inclui plano arquivado que tem sessão concluída na semana', async () => {
    const plano = await repo.savePlan(entrada({ weeklyTargetSeconds: 120 * MIN }), em(-60));
    await sessaoConcluida(plano.id, em(0, '2026-12-14'), 30);
    await repo.archivePlan(plano.id, em(0));
    const resumo = await repo.weekSummary(HOJE);
    expect(resumo.find((r) => r.planId === plano.id)).toEqual({
      planId: plano.id,
      validSeconds: 30 * MIN,
      weeklyTargetSeconds: 120 * MIN,
    });
  });

  it('não inclui plano arquivado sem sessões na semana', async () => {
    const plano = await repo.savePlan(entrada(), em(-60));
    await sessaoConcluida(plano.id, em(0, '2026-12-13'), 30); // semana anterior
    await repo.archivePlan(plano.id, em(0));
    expect((await repo.weekSummary(HOJE)).find((r) => r.planId === plano.id)).toBeUndefined();
  });

  it('não inclui plano arquivado cuja única sessão da semana foi descartada', async () => {
    const plano = await repo.savePlan(entrada(), em(-60));
    const s = await repo.start(plano.id, em(0), FUSO);
    await repo.discard(s.id, em(20));
    await repo.archivePlan(plano.id, em(30));
    expect((await repo.weekSummary(HOJE)).find((r) => r.planId === plano.id)).toBeUndefined();
  });

  it('o XP de adesão continua excluindo o plano arquivado', async () => {
    const plano = await repo.savePlan(entrada({ weeklyTargetSeconds: 10 * MIN }), em(-60));
    await sessaoConcluida(plano.id, em(0), 30);
    await repo.archivePlan(plano.id, em(40));
    expect((await new XpRepository(db).summary(HOJE)).weeklyAdherencePercent).toBeNull();
  });
});

describe('savePlan — campos preservados na edição', () => {
  it('editar plano arquivado com archivedAt: undefined mantém o arquivamento', async () => {
    const plano = await repo.savePlan(entrada(), em(-60));
    await repo.archivePlan(plano.id, em(0));
    const editado = await repo.savePlan(comExtras(entrada({ id: plano.id, name: 'Outro' }), { archivedAt: undefined }), em(10));
    expect(editado.archivedAt).toBe(em(0));
    expect((await db.focusPlans.get(plano.id))?.archivedAt).toBe(em(0));
  });

  it('editar plano ativo com archivedAt na entrada não o arquiva', async () => {
    const plano = await repo.savePlan(entrada(), em(-60));
    await repo.savePlan(comExtras(entrada({ id: plano.id }), { archivedAt: em(5) }), em(10));
    expect((await db.focusPlans.get(plano.id))?.archivedAt).toBeUndefined();
    expect((await repo.listPlans()).map((p) => p.id)).toContain(plano.id);
  });

  it('createdAtUtc na entrada é ignorado na edição', async () => {
    const plano = await repo.savePlan(entrada(), em(-60));
    const editado = await repo.savePlan(comExtras(entrada({ id: plano.id }), { createdAtUtc: em(500) }), em(10));
    expect(editado.createdAtUtc).toBe(em(-60));
    expect((await db.focusPlans.get(plano.id))?.createdAtUtc).toBe(em(-60));
  });

  it('criar com archivedAt/createdAtUtc na entrada os ignora', async () => {
    const plano = await repo.savePlan(comExtras(entrada(), { archivedAt: em(1), createdAtUtc: em(500) }), em(0));
    expect(plano.archivedAt).toBeUndefined();
    expect(plano.createdAtUtc).toBe(em(0));
  });
});
