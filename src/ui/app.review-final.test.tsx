// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../data';
import { RotinaDB } from '../data/db';
import { enqueueEvent } from '../data/event-queue';
import { deviceTimeZone, localToUtc } from '../domain/time';
import { App } from './app';

/**
 * Revisão final do corte 3 (casca):
 * - Item 1: água tocada na notificação aparece nas telas já abertas. Depois que a
 *   consolidação grava eventos (ao abrir, em `visibilitychange`, em
 *   `rotina:events-queued` e em `rotina:open`), Água/Hoje/painel leem de novo sem
 *   trocar de aba e sem perder o que estiver sendo digitado. Na abertura a frio com
 *   `?abrir=agua`, Água mostra o total já consolidado.
 * - Item 3: ao concluir ou recusar o cadastro inicial, o foco vai para o h1 de Hoje.
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '15:00', FUSO).utc;
const ANTES = localToUtc(HOJE, '10:00', FUSO).utc;
const ESPERA = { timeout: 3000 };

let db: RotinaDB;
let data: DataLayer;
let swFalso: EventTarget & { ready: Promise<unknown> };
let visibilidade: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-app-rf-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  swFalso = Object.assign(new EventTarget(), {
    ready: Promise.resolve({
      showNotification: vi.fn(() => Promise.resolve()),
      getNotifications: vi.fn(() => Promise.resolve([])),
    }),
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    value: swFalso,
    configurable: true,
    writable: true,
  });
  visibilidade = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibilidade,
  });
  window.history.replaceState(null, '', '/');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  window.history.replaceState(null, '', '/');
  await db.delete();
  await data.eventQueue.delete();
});

async function usuarioAntigo(): Promise<void> {
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await data.profile.update({ setupStatus: 'skipped' });
}

async function aguaNoBanco(ml: number): Promise<void> {
  await data.water.addLog({
    amountMl: ml,
    occurredAtUtc: ANTES,
    timeZoneId: FUSO,
    source: 'quick_add',
  });
}

async function aguaNaFila(id: string, ml: number): Promise<void> {
  await enqueueEvent(data.eventQueue, {
    id,
    type: 'water',
    amountMl: ml,
    occurredAtUtc: AGORA,
    timeZoneId: FUSO,
  });
}

function totalNaTela(): string {
  return document.querySelector('.summary__value')?.textContent ?? '';
}

async function aguaAberta(totalEsperado: RegExp): Promise<void> {
  const nav = await screen.findByRole('navigation', { name: /seções/i }, ESPERA);
  fireEvent.click(within(nav).getByRole('button', { name: 'Saúde' }));
  await screen.findByRole('heading', { level: 1, name: 'Água' }, ESPERA);
  await waitFor(() => expect(totalNaTela()).toMatch(totalEsperado), ESPERA);
  // Dá tempo para a casca começar a ouvir o SW e terminar a consolidação da abertura.
  await new Promise((r) => setTimeout(r, 150));
}

describe('item 1: a água da notificação aparece na tela já aberta', () => {
  it('Água com 1250 ml; +250 na fila e "rotina:events-queued" ⇒ 1500 ml sem trocar de aba', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    render(<App data={data} />);
    await aguaAberta(/^1250 ml/);

    await aguaNaFila('ev-1', 250);
    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:events-queued' } }));

    await waitFor(() => expect(totalNaTela()).toMatch(/^1500 ml/), ESPERA);
    expect(screen.getByRole('heading', { level: 1, name: 'Água' })).toBeTruthy();
  });

  it('o mesmo com "visibilitychange" (voltar ao primeiro plano)', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    render(<App data={data} />);
    await aguaAberta(/^1250 ml/);

    await aguaNaFila('ev-2', 250);
    document.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => expect(totalNaTela()).toMatch(/^1500 ml/), ESPERA);
  });

  it('"rotina:open" com Água já aberta consolida e lê de novo', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    render(<App data={data} />);
    await aguaAberta(/^1250 ml/);

    await aguaNaFila('ev-3', 250);
    swFalso.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'rotina:open', target: 'agua' },
      }),
    );

    await waitFor(() => expect(totalNaTela()).toMatch(/^1500 ml/), ESPERA);
  });

  it('a frio com "?abrir=agua", Água mostra o total já consolidado', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    await aguaNaFila('ev-4', 250);
    // Consolidação lenta: a tela de Água monta e lê antes de a fila entrar no banco.
    const real = data.events.consolidate.bind(data.events);
    vi.spyOn(data.events, 'consolidate').mockImplementation(async (agora) => {
      await new Promise((r) => setTimeout(r, 200));
      return real(agora);
    });
    window.history.replaceState(null, '', '/?abrir=agua');
    render(<App data={data} />);

    await screen.findByRole('heading', { level: 1, name: 'Água' }, ESPERA);
    await waitFor(() => expect(totalNaTela()).toMatch(/^1500 ml/), ESPERA);
  });

  it('ler de novo não apaga o que a pessoa está digitando no formulário de Água', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    render(<App data={data} />);
    await aguaAberta(/^1250 ml/);
    const meta = screen.getByLabelText(/meta pessoal por dia/i) as HTMLInputElement;
    meta.value = '2300';
    fireEvent.input(meta);

    await aguaNaFila('ev-5', 250);
    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:events-queued' } }));

    await waitFor(() => expect(totalNaTela()).toMatch(/^1500 ml/), ESPERA);
    expect((screen.getByLabelText(/meta pessoal por dia/i) as HTMLInputElement).value).toBe('2300');
  });

  it('Hoje aberto também lê de novo (painel e linha da água)', async () => {
    await usuarioAntigo();
    await aguaNoBanco(1250);
    render(<App data={data} />);
    await screen.findByText(/água registrada hoje/i, undefined, ESPERA);
    await new Promise((r) => setTimeout(r, 150));
    const antes = (await screen.findByRole('main')).textContent ?? '';
    expect(antes).toMatch(/1[.]?250 ml/);

    await aguaNaFila('ev-6', 250);
    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:events-queued' } }));

    await waitFor(() => expect(screen.getByRole('main').textContent ?? '').toMatch(/1[.]?500 ml/), ESPERA);
  });
});

describe('item 3: foco no h1 de Hoje ao sair do cadastro inicial', () => {
  async function cadastroAberto(): Promise<void> {
    render(<App data={data} />);
    fireEvent.click(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i }, ESPERA));
    await screen.findByRole('heading', { level: 2, name: /sua altura/i }, ESPERA);
  }

  async function pularAteAgoraNao(): Promise<void> {
    for (let i = 0; i < 10 && !screen.queryByRole('button', { name: /agora não/i }); i++) {
      const titulo = screen.getByRole('heading', { level: 2 }).textContent;
      fireEvent.click(screen.getByRole('button', { name: 'Pular' }));
      await waitFor(() => {
        const atual = screen.queryByRole('heading', { level: 2 })?.textContent;
        expect(atual !== titulo || screen.queryByRole('button', { name: /agora não/i }) !== null).toBe(true);
      }, ESPERA);
    }
  }

  it('"Agora não" leva o foco para o h1 "Hoje"', async () => {
    await cadastroAberto();
    await pularAteAgoraNao();
    fireEvent.click(screen.getByRole('button', { name: /agora não/i }));

    const h1 = await screen.findByRole('heading', { level: 1, name: /^hoje$/i }, ESPERA);
    await waitFor(() => expect(document.activeElement).toBe(h1), ESPERA);
    expect(h1.getAttribute('tabindex')).toBe('-1');
  });
});
