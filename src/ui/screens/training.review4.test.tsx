// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { PlanExercise, TrainingPlan, WorkoutSession } from '../../domain/training/types';
import { TrainingScreen } from './training';

/**
 * Revisão 4 da tela de treino:
 * - Confirmar "Concluir" não perde o foco: com faltantes, vai para o título do painel
 *   "Você não fez…"; sem painel, para "Próxima sessão" (#proxima-titulo). Salvar ou
 *   fechar o painel também leva o foco para "Próxima sessão".
 * - O campo do descanso pergunta "Quanto tempo descansar?" só no descanso da 1ª série
 *   da sessão; a partir da 2ª, vira "Mudar o descanso".
 */

const HOJE = '2026-12-16';
const AGORA = localToUtc(HOJE, '18:00', deviceTimeZone()).utc;

const SUPINO = { id: 'cat-supino-reto-halteres', nome: 'Supino reto com halteres' };
const AGACHAMENTO = { id: 'cat-agachamento-goblet', nome: 'Agachamento segurando halter' };
const TERRA = { id: 'cat-levantamento-terra-romeno', nome: 'Terra romeno com barra' };
const FLEXAO = { id: 'cat-flexao-de-bracos', nome: 'Flexão de braços' };

let db: RotinaDB;
let data: DataLayer;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-treino-r4-${crypto.randomUUID()}`);
  data = createDataLayer(db);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

function px(exerciseId: string, extra: Partial<PlanExercise> = {}): PlanExercise {
  return { exerciseId, plannedSets: 1, repMin: 10, repMax: 10, restSeconds: 90, ...extra };
}

/** A com supino e agachamento (1 série cada); B e C com um exercício. */
function plano(aExercicios = [SUPINO, AGACHAMENTO]): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    days: [
      { id: 'dia-a', label: 'A', exercises: aExercicios.map((e) => px(e.id)) },
      { id: 'dia-b', label: 'B', exercises: [px(TERRA.id)] },
      { id: 'dia-c', label: 'C', exercises: [px(FLEXAO.id)] },
    ],
    allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
    isActive: true,
  };
}

async function preparar(p: TrainingPlan = plano()): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(p);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function sessaoAtual(): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.where('status').equals('in_progress').first();
}

async function iniciar(): Promise<void> {
  render(<TrainingScreen data={data} />);
  const regiao = await screen.findByRole('region', { name: /próxima sessão/i });
  fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
  await waitFor(async () => expect(await sessaoAtual()).toBeDefined());
}

async function semGravacaoEmAndamento(): Promise<void> {
  await waitFor(() => {
    for (const b of screen.queryAllByRole('button', { name: /registrar série|concluir treino/i })) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
    }
  });
}

async function registrar(nome: string): Promise<void> {
  const g = await screen.findByRole('group', { name: nome });
  const antes = await db.setLogs.count();
  preencher(within(g).getByRole('spinbutton', { name: /carga/i }), '20');
  preencher(within(g).getByRole('spinbutton', { name: /repetições/i }), '10');
  await semGravacaoEmAndamento();
  fireEvent.click(within(g).getByRole('button', { name: /registrar série/i }));
  await waitFor(async () => expect(await db.setLogs.count()).toBe(antes + 1));
  await semGravacaoEmAndamento();
}

async function concluir(): Promise<void> {
  await semGravacaoEmAndamento();
  fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));
  const dialogo = await screen.findByRole('dialog');
  fireEvent.click(within(dialogo).getByRole('button', { name: /confirmar/i }));
  await waitFor(async () => expect(await sessaoAtual()).toBeUndefined());
}

function tituloProxima(): HTMLElement {
  const h = document.getElementById('proxima-titulo');
  if (!h) throw new Error('sem #proxima-titulo');
  return h;
}

describe('foco depois de concluir', () => {
  it('com faltantes, o foco vai para o título "Você não fez…"', async () => {
    await preparar();
    await iniciar();
    await registrar(SUPINO.nome);
    await concluir();
    const regiao = await screen.findByRole('region', { name: /^você não fez/i });
    const titulo = within(regiao).getByRole('heading', { name: /você não fez/i });
    await waitFor(() => expect(document.activeElement).toBe(titulo));
    expect(titulo.getAttribute('tabindex')).toBe('-1');
  });

  it('sem faltantes, o foco vai para "Próxima sessão"', async () => {
    await preparar(plano([SUPINO]));
    await iniciar();
    await registrar(SUPINO.nome);
    await concluir();
    await waitFor(() => expect(document.activeElement).toBe(tituloProxima()));
    expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull();
  });

  it('salvar o painel ("Não passar") leva o foco para "Próxima sessão"', async () => {
    await preparar();
    await iniciar();
    await registrar(SUPINO.nome);
    await concluir();
    const regiao = await screen.findByRole('region', { name: /^você não fez/i });
    fireEvent.click(within(regiao).getByRole('button', { name: /salvar/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull());
    expect(document.activeElement).toBe(tituloProxima());
  });

  it('salvar com destino escolhido também leva o foco para "Próxima sessão"', async () => {
    await preparar();
    await iniciar();
    await registrar(SUPINO.nome);
    await concluir();
    const regiao = await screen.findByRole('region', { name: /^você não fez/i });
    const select = within(regiao).getByRole('combobox', { name: new RegExp(AGACHAMENTO.nome, 'i') }) as HTMLSelectElement;
    const c = Array.from(select.options).find((o) => o.textContent?.trim() === 'C');
    preencher(select, c?.value ?? '');
    fireEvent.click(within(regiao).getByRole('button', { name: /salvar/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull());
    expect(await db.trainingCarryovers.count()).toBe(1);
    expect(document.activeElement).toBe(tituloProxima());
  });
});

describe('rótulo do campo do descanso', () => {
  it('na 1ª série: "Quanto tempo descansar?"', async () => {
    await preparar(plano([{ ...SUPINO }]));
    await iniciar();
    await registrar(SUPINO.nome);
    expect(await screen.findByLabelText(/quanto tempo descansar\? \(segundos\)/i)).toBeTruthy();
    expect(screen.queryByLabelText(/mudar o descanso/i)).toBeNull();
  });

  it('a partir da 2ª série: "Mudar o descanso (segundos)", com o padrão da sessão', async () => {
    await preparar();
    await iniciar();
    await registrar(SUPINO.nome);
    await screen.findByLabelText(/quanto tempo descansar/i);
    await registrar(AGACHAMENTO.nome);
    const campo = (await screen.findByLabelText(/^mudar o descanso \(segundos\)/i)) as HTMLInputElement;
    expect(campo.value).toBe('90');
    expect(screen.queryByLabelText(/quanto tempo descansar/i)).toBeNull();
  });
});
