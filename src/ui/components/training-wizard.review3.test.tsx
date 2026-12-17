// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { TrainingWizard } from './training-wizard';

/** Revisão 3 (Sentinela): o passo 4 recusa séries, repetições e descanso fora dos limites. */

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-assistente-r3-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.training.ensureFullCatalog();
});

afterEach(async () => {
  cleanup();
  await db.delete();
  await data.eventQueue.delete();
});

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function continuar(): void {
  fireEvent.click(screen.getByRole('button', { name: /^continuar$/i }));
}

async function titulo(nome: RegExp): Promise<HTMLElement> {
  const regiao = await screen.findByRole('region', { name: /assistente de treino/i });
  return within(regiao).findByRole('heading', { level: 2, name: nome });
}

async function noSupino(): Promise<HTMLElement> {
  render(<TrainingWizard data={data} onCreated={vi.fn()} />);
  await titulo(/quantas vezes por semana/i);
  preencher(screen.getByLabelText(/^vezes por semana$/i), '2');
  fireEvent.click(screen.getByRole('checkbox', { name: /^seg/i }));
  fireEvent.click(screen.getByRole('checkbox', { name: /^qui/i }));
  continuar();
  await titulo(/divisão/i);
  fireEvent.click(screen.getByRole('radio', { name: /^A\b/ }));
  continuar();
  await titulo(/grupamentos do treino A/i);
  fireEvent.click(screen.getByRole('checkbox', { name: /^peito$/i }));
  continuar();
  await titulo(/exercícios do treino A/i);
  fireEvent.click(screen.getByRole('checkbox', { name: /^supino reto com barra/i }));
  return screen.findByRole('group', { name: /supino reto com barra/i });
}

describe('assistente: limites da prescrição (revisão 3)', () => {
  it.each([
    [/^séries/i, '21', /séries.*1 a 20/i],
    [/^repetições/i, '101', /repetições.*1 a 100/i],
    [/^descanso/i, '0', /descanso.*1 a 600/i],
    [/^descanso/i, '601', /descanso.*1 a 600/i],
  ])('%s = %s ⇒ erro claro e não avança', async (campo, valor, mensagem) => {
    const grupo = await noSupino();
    preencher(within(grupo).getByLabelText(campo), valor);
    continuar();
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(mensagem);
    expect(screen.getByRole('heading', { level: 2, name: /exercícios do treino A/i })).toBeTruthy();
  });
});
