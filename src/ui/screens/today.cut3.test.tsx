// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { DaySummaryTarget } from '../../domain/day-summary';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { TrainingPlan } from '../../domain/training/types';
import type { ScreenProps } from '../tabs';
import { TodayScreen } from './today';

/**
 * T-329: a tela Hoje do corte 3. Contrato assumido (props OPCIONAIS, D3-14: sem a prop,
 * a tela fica como antes e os testes antigos `today*.test.tsx` não veem a novidade):
 * - `onOpenSummary(target)`: com ela, Hoje mostra o `DaySummaryPanel` (título h2 "Hoje")
 *   no topo, antes dos resumos antigos; tocar num item chama `onOpenSummary` com o alvo
 *   do item ('water' | 'nutrition' | 'medications' | 'training').
 * - `onOpenWizard()`: com ela e SEM plano de treino, Hoje mostra um atalho (botão com
 *   "assistente" no nome) que chama `onOpenWizard`. Com plano, nada de atalho.
 * - Continua um único h1 ("Hoje").
 * Como as props ainda não existem no tipo, os testes montam as props com `as ScreenProps`.
 */

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-hoje-c3-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

const PLANO: TrainingPlan = {
  id: 'plano-ab',
  name: 'AB',
  revision: 1,
  days: [
    { id: 'dia-a', label: 'A', exercises: [] },
    { id: 'dia-b', label: 'B', exercises: [] },
  ],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

function montar(extra: Record<string, unknown>): void {
  render(<TodayScreen {...({ data, ...extra } as ScreenProps)} />);
}

/** Espera a tela carregar (o resumo de água sempre aparece) e um pouco mais para os extras. */
async function carregada(): Promise<void> {
  await screen.findByText(/água registrada hoje/i);
  await new Promise((r) => setTimeout(r, 150));
}

async function painel(): Promise<HTMLElement> {
  const titulo = await screen.findByRole('heading', { level: 2, name: /^hoje$/i });
  const secao = titulo.closest('section');
  if (!secao) throw new Error('o título "Hoje" do painel não está numa seção');
  return secao;
}

describe('TodayScreen (corte 3) — painel do dia (H23)', () => {
  it('com onOpenSummary, mostra o painel "Hoje" com título h2', async () => {
    montar({ onOpenSummary: vi.fn() });

    expect(await painel()).toBeTruthy();
  });

  it('o painel fica no topo, antes do resumo de água da tela', async () => {
    montar({ onOpenSummary: vi.fn() });
    const p = await painel();
    const resumo = await screen.findByText(/água registrada hoje/i);

    expect(p.compareDocumentPosition(resumo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('tocar no item de água chama onOpenSummary("water")', async () => {
    const onOpenSummary = vi.fn<(t: DaySummaryTarget) => void>();
    montar({ onOpenSummary });

    fireEvent.click(await within(await painel()).findByRole('button', { name: /^água \d/i }));

    expect(onOpenSummary).toHaveBeenCalledWith('water');
  });

  it('tocar no item de treino chama onOpenSummary("training")', async () => {
    await data.training.savePlan(PLANO);
    const onOpenSummary = vi.fn<(t: DaySummaryTarget) => void>();
    montar({ onOpenSummary });

    fireEvent.click(await within(await painel()).findByRole('button', { name: /^treino a pendente$/i }));

    expect(onOpenSummary).toHaveBeenCalledWith('training');
  });

  it('com o painel, continua um único h1 ("Hoje")', async () => {
    montar({ onOpenSummary: vi.fn() });
    await painel();
    await carregada();

    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent?.trim())).toEqual(['Hoje']);
  });

  it('sem onOpenSummary, a tela fica como antes (sem painel)', async () => {
    montar({});
    await carregada();

    expect(screen.queryByRole('heading', { level: 2, name: /^hoje$/i })).toBeNull();
  });

  it('com o painel, a linha do tempo continua aparecendo', async () => {
    await data.training.savePlan(PLANO);
    montar({ onOpenSummary: vi.fn() });

    expect(await screen.findByRole('list', { name: /linha do tempo/i })).toBeTruthy();
    expect(await screen.findByRole('button', { name: /abrir treino/i })).toBeTruthy();
  });
});

describe('TodayScreen (corte 3) — atalho para o assistente (H18)', () => {
  it('sem plano de treino e com onOpenWizard, mostra o atalho', async () => {
    montar({ onOpenWizard: vi.fn() });

    expect(await screen.findByRole('button', { name: /assistente/i })).toBeTruthy();
  });

  it('tocar no atalho chama onOpenWizard', async () => {
    const onOpenWizard = vi.fn();
    montar({ onOpenWizard });

    fireEvent.click(await screen.findByRole('button', { name: /assistente/i }));

    expect(onOpenWizard).toHaveBeenCalledTimes(1);
  });

  it('com plano de treino, não há atalho', async () => {
    await data.training.savePlan(PLANO);
    montar({ onOpenWizard: vi.fn() });

    await screen.findByRole('button', { name: /abrir treino/i });
    await carregada();
    expect(screen.queryByRole('button', { name: /assistente/i })).toBeNull();
  });

  it('sem onOpenWizard, não há atalho (a tela fica como antes)', async () => {
    montar({});
    await carregada();

    expect(screen.queryByRole('button', { name: /assistente/i })).toBeNull();
  });

  it('o atalho não grava nada', async () => {
    const onOpenWizard = vi.fn();
    montar({ onOpenWizard });

    fireEvent.click(await screen.findByRole('button', { name: /assistente/i }));
    await new Promise((r) => setTimeout(r, 50));

    expect(await db.trainingPlans.count()).toBe(0);
  });
});
