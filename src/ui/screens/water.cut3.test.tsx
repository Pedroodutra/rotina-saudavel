// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { DAY_NOTIFICATION_TAG, PRIVATE_NOTIFICATION_TITLE } from '../../domain/day-notification';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { WaterScreen } from './water';

/**
 * T-325 (H21): Água → "Mostrar na barra de notificações".
 * Contrato de UI assumido:
 * - Uma região "Barra de notificações" (título `h2`) na tela de Água.
 * - Suporte vem de `notificationSupport()` (T-324):
 *   - 'supported' (Android/Chrome, `Notification.maxActions` ≥ 2): botão "Mostrar na barra
 *     de notificações" e os campos "Primeiro botão (ml)" e "Segundo botão (ml)" (padrão 250
 *     e 500, ou os gravados em `profile.dayNotification.amountsMl`).
 *   - 'no_actions' (iPhone): texto explicando que no iPhone a notificação não tem botões
 *     e indicando o atalho na tela de início; sem o botão e sem os campos.
 *   - 'unsupported': sem o botão.
 * - A permissão só é pedida no toque do botão (nunca ao abrir a tela).
 * - Tocar valida os dois valores (inteiro de ml > 0; senão `alert` e nada é pedido nem
 *   gravado), pede a permissão e, se concedida, grava `profile.dayNotification`
 *   (`enabled: true`, `amountsMl` dos campos, `hideDetails` mantido ou `true` por padrão)
 *   e mostra a notificação (`showDayNotification` com o estado do banco: `tag` do dia,
 *   título com o total ou "Rotina" quando `hideDetails`, botões "+N ml").
 * - Permissão negada ⇒ `alert` claro (fala da permissão e de onde liberar), nada é
 *   gravado e nada é mostrado.
 * - A região explica os limites: no máximo 2 botões, dá para dispensar a notificação
 *   (ela volta ao abrir o app ou ao tocar de novo) e a virada do dia.
 * Nomes evitados de propósito (testes antigos de Água usam `getBy…`): nenhum botão novo
 * com "Salvar" ou "Registrar", nenhum rótulo com "início", "fim", "meta" ou "intervalo",
 * e nenhum `alert` sem erro.
 * Fakes: `Notification` (permissão, `maxActions`, `requestPermission`) e
 * `navigator.serviceWorker` (`ready` ⇒ registro com `showNotification`).
 */

const HOJE = '2026-12-17';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '11:55', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;
let showNotification: ReturnType<typeof vi.fn>;
let requestPermission: ReturnType<typeof vi.fn>;
let NotificationFalsa: Record<string, unknown>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-agua-barra-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
  showNotification = vi.fn(() => Promise.resolve());
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('sem rede'))));
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Object.defineProperty(navigator, 'serviceWorker', { value: undefined, configurable: true, writable: true });
  await db.delete();
  await data.eventQueue.delete();
});

/** Instala os fakes. `resposta` é o que `requestPermission` devolve (e vira `permission`). */
function instalar(opcoes: { maxActions?: number; resposta?: NotificationPermission; permission?: NotificationPermission } = {}): void {
  const { resposta = 'granted', permission = 'default' } = opcoes;
  NotificationFalsa = { permission };
  requestPermission = vi.fn(() => {
    NotificationFalsa.permission = resposta;
    return Promise.resolve(resposta);
  });
  NotificationFalsa.requestPermission = requestPermission;
  if (opcoes.maxActions !== undefined) NotificationFalsa.maxActions = opcoes.maxActions;
  vi.stubGlobal('Notification', NotificationFalsa);
  const registro = { showNotification, getNotifications: vi.fn(() => Promise.resolve([])) };
  const sw = Object.assign(new EventTarget(), { ready: Promise.resolve(registro) });
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true, writable: true });
}

function android(opcoes: { resposta?: NotificationPermission; permission?: NotificationPermission } = {}): void {
  instalar({ maxActions: 2, ...opcoes });
}

function iphone(): void {
  instalar({});
}

async function aguaComMeta(totalMl: number, metaMl: number): Promise<void> {
  await data.water.saveConfig(
    { start: '08:00', end: '22:00', intervalMinutes: 120 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500], dailyGoalMl: metaMl },
    FUSO,
    '2026-12-01',
  );
  await data.water.addLog({ amountMl: totalMl, occurredAtUtc: localToUtc(HOJE, '09:00', FUSO).utc, timeZoneId: FUSO, source: 'manual' });
}

async function mostrarDetalhes(): Promise<void> {
  await db.profile.update('singleton', { dayNotification: { enabled: false, amountsMl: [250, 500], hideDetails: false } });
}

function regiao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /barra de notificações/i });
}

async function botaoMostrar(): Promise<HTMLElement> {
  return within(await regiao()).findByRole('button', { name: /mostrar na barra de notificações/i });
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function campos(): Promise<{ primeiro: HTMLInputElement; segundo: HTMLInputElement }> {
  const r = await regiao();
  return {
    primeiro: (await within(r).findByLabelText(/primeiro botão/i)) as HTMLInputElement,
    segundo: within(r).getByLabelText(/segundo botão/i) as HTMLInputElement,
  };
}

function ultimaNotificacao(): { title: string; options: { tag?: string; actions?: Array<{ title: string }>; silent?: boolean } } {
  const chamada = showNotification.mock.calls.at(-1) as [string, { tag?: string; actions?: Array<{ title: string }>; silent?: boolean }] | undefined;
  if (!chamada) throw new Error('nenhuma notificação mostrada');
  return { title: chamada[0], options: chamada[1] };
}

async function preferencias() {
  return (await data.profile.get())?.dayNotification;
}

describe('Água → barra de notificações: a região', () => {
  it('existe na tela de Água, com título h2', async () => {
    android();
    render(<WaterScreen data={data} />);
    expect(within(await regiao()).getByRole('heading', { level: 2, name: /barra de notificações/i })).toBeTruthy();
  });

  it('explica o limite de 2 botões', async () => {
    android();
    render(<WaterScreen data={data} />);
    expect((await regiao()).textContent ?? '').toMatch(/(2|dois) botões/i);
  });

  it('explica que dá para dispensar a notificação e que ela volta', async () => {
    android();
    render(<WaterScreen data={data} />);
    expect((await regiao()).textContent ?? '').toMatch(/dispens/i);
  });

  it('explica a virada do dia', async () => {
    android();
    render(<WaterScreen data={data} />);
    expect((await regiao()).textContent ?? '').toMatch(/virada do dia/i);
  });
});

describe('Água → barra de notificações: permissão só num toque', () => {
  it('abrir a tela não pede a permissão', async () => {
    android();
    render(<WaterScreen data={data} />);
    await botaoMostrar();
    await new Promise((r) => setTimeout(r, 100));
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('abrir a tela com a notificação já ligada também não pede', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: true } });
    android();
    render(<WaterScreen data={data} />);
    await botaoMostrar();
    await new Promise((r) => setTimeout(r, 100));
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('tocar "Mostrar na barra de notificações" pede a permissão uma vez', async () => {
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
  });
});

describe('Água → barra de notificações: com suporte (Android)', () => {
  it('permissão concedida ⇒ mostra a notificação "Água hoje: 1.250 de 2.000 ml"', async () => {
    await aguaComMeta(1250, 2000);
    await mostrarDetalhes();
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(ultimaNotificacao().title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('a notificação usa a tag do dia e é silenciosa', async () => {
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(ultimaNotificacao().options).toMatchObject({ tag: DAY_NOTIFICATION_TAG, silent: true });
  });

  it('os botões padrão são "+250 ml" e "+500 ml"', async () => {
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(ultimaNotificacao().options.actions?.map((a) => a.title)).toEqual(['+250 ml', '+500 ml']);
  });

  it('grava a preferência ligada, com os botões e "esconder detalhes" ligado por padrão', async () => {
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(async () => expect(await preferencias()).toEqual({ enabled: true, amountsMl: [250, 500], hideDetails: true }));
  });

  it('sem preferência anterior, a notificação mostrada é a privada ("Rotina")', async () => {
    await aguaComMeta(1250, 2000);
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(ultimaNotificacao().title).toBe(PRIVATE_NOTIFICATION_TITLE);
  });

  it('mantém "esconder detalhes" desligado quando a pessoa já tinha desligado', async () => {
    await mostrarDetalhes();
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(async () => expect(await preferencias()).toMatchObject({ enabled: true, hideDetails: false }));
  });

  it('com a permissão já concedida, mostra a notificação no toque', async () => {
    android({ permission: 'granted' });
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
  });
});

describe('Água → barra de notificações: os 2 botões configuráveis', () => {
  it('os campos começam com 250 e 500', async () => {
    android();
    render(<WaterScreen data={data} />);
    const { primeiro, segundo } = await campos();
    expect(primeiro.value).toBe('250');
    expect(segundo.value).toBe('500');
  });

  it('os campos mostram os valores gravados (300 e 750)', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [300, 750], hideDetails: true } });
    android();
    render(<WaterScreen data={data} />);
    await waitFor(async () => {
      const { primeiro, segundo } = await campos();
      expect([primeiro.value, segundo.value]).toEqual(['300', '750']);
    });
  });

  it('trocar para 300 e 750 grava os botões e a notificação mostra "+300 ml" e "+750 ml"', async () => {
    android();
    render(<WaterScreen data={data} />);
    const { primeiro, segundo } = await campos();
    preencher(primeiro, '300');
    preencher(segundo, '750');
    fireEvent.click(await botaoMostrar());
    await waitFor(async () => expect((await preferencias())?.amountsMl).toEqual([300, 750]));
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(ultimaNotificacao().options.actions?.map((a) => a.title)).toEqual(['+300 ml', '+750 ml']);
  });

  it('são exatamente 2 campos de botão (o Android aceita no máximo 2)', async () => {
    android();
    render(<WaterScreen data={data} />);
    await campos();
    expect(within(await regiao()).queryAllByLabelText(/botão \(ml\)/i)).toHaveLength(2);
  });

  it.each(['0', '-50', '2,5', '', 'abc'])('valor "%s" ⇒ aviso, sem pedir permissão e sem gravar', async (valor) => {
    android();
    render(<WaterScreen data={data} />);
    const { primeiro } = await campos();
    preencher(primeiro, valor);
    fireEvent.click(await botaoMostrar());
    expect(await within(await regiao()).findByRole('alert')).toBeTruthy();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(showNotification).not.toHaveBeenCalled();
    expect(await preferencias()).toBeUndefined();
  });
});

describe('Água → barra de notificações: permissão negada', () => {
  it('mostra uma mensagem clara sobre a permissão', async () => {
    android({ resposta: 'denied' });
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    const aviso = await within(await regiao()).findByRole('alert');
    expect(aviso.textContent ?? '').toMatch(/permiss/i);
  });

  it('não mostra a notificação', async () => {
    android({ resposta: 'denied' });
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await within(await regiao()).findByRole('alert');
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('não grava a notificação como ligada', async () => {
    android({ resposta: 'denied' });
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    await within(await regiao()).findByRole('alert');
    expect((await preferencias())?.enabled ?? false).toBe(false);
  });

  it('fechar o pedido sem responder ("default") também mostra o aviso', async () => {
    android({ resposta: 'default' });
    render(<WaterScreen data={data} />);
    fireEvent.click(await botaoMostrar());
    expect(await within(await regiao()).findByRole('alert')).toBeTruthy();
    expect(showNotification).not.toHaveBeenCalled();
  });
});

describe('Água → barra de notificações: iPhone (no_actions)', () => {
  it('explica que no iPhone a notificação não tem botões', async () => {
    iphone();
    render(<WaterScreen data={data} />);
    expect((await regiao()).textContent ?? '').toMatch(/iphone/i);
  });

  it('indica o atalho na tela de início', async () => {
    iphone();
    render(<WaterScreen data={data} />);
    expect((await regiao()).textContent ?? '').toMatch(/tela de início/i);
  });

  it('não mostra o botão nem os campos de botão', async () => {
    iphone();
    render(<WaterScreen data={data} />);
    const r = await regiao();
    await waitFor(() => expect((r.textContent ?? '').length).toBeGreaterThan(0));
    expect(within(r).queryByRole('button', { name: /mostrar na barra/i })).toBeNull();
    expect(within(r).queryByLabelText(/primeiro botão/i)).toBeNull();
  });

  it('não pede a permissão', async () => {
    iphone();
    render(<WaterScreen data={data} />);
    await regiao();
    await new Promise((r) => setTimeout(r, 100));
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe('Água → barra de notificações: sem suporte', () => {
  it('sem Notification nem service worker, não oferece o botão', async () => {
    render(<WaterScreen data={data} />);
    await screen.findByText(/total de hoje/i);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole('button', { name: /mostrar na barra/i })).toBeNull();
  });
});
