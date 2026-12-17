import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_QUEUE_DB_NAME, EventQueueDB } from '../data/event-queue';
import { DAY_NOTIFICATION_TAG, type DayNotificationState } from '../domain/day-notification';

/**
 * Revisão da onda 5 (T-324): correções do `notificationclick`.
 * Mesmo `self` falso do `sw.notification.test.ts`.
 * - Toque no texto com uma aba aberta: manda `{ type: 'rotina:open', target: 'agua' }`
 *   para a aba ANTES de focá-la (a casca roteia; nada de `navigate()`).
 * - `data` inválido ou botão desconhecido na notificação do dia: abre o app em Água
 *   (fallback); outra tag continua sem efeito.
 * - Se mostrar a notificação de novo falhar, as abas são avisadas mesmo assim
 *   (`rotina:events-queued`), porque o evento já está na fila.
 */

const workbox = vi.hoisted(() => ({
  precacheAndRoute: vi.fn(),
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: vi.fn(() => ({})),
  registerRoute: vi.fn(),
  NavigationRoute: vi.fn(function NavigationRoute() {
    /* simulado */
  }),
}));

vi.mock('workbox-precaching', () => ({
  precacheAndRoute: workbox.precacheAndRoute,
  cleanupOutdatedCaches: workbox.cleanupOutdatedCaches,
  createHandlerBoundToURL: workbox.createHandlerBoundToURL,
}));

vi.mock('workbox-routing', () => ({
  registerRoute: workbox.registerRoute,
  NavigationRoute: workbox.NavigationRoute,
}));

vi.mock('workbox-core', () => ({
  clientsClaim: vi.fn(),
  setCacheNameDetails: vi.fn(),
}));

type Listener = (event: unknown) => unknown;

interface ClienteFalso {
  url: string;
  type: 'window';
  focused: boolean;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
  postMessage: ReturnType<typeof vi.fn>;
}

const SW_MODULE = './sw';
const SP = 'America/Sao_Paulo';
/** 17/12/2026 11:55 em São Paulo: o almoço das 12:30 está a 35 min (fora da janela de 15). */
const AGORA = '2026-12-17T14:55:00.000Z';

const ESTADO: DayNotificationState = {
  version: 1,
  localDate: '2026-12-17',
  timeZoneId: SP,
  waterTotalMl: 1250,
  waterGoalMl: 2000,
  amountsMl: [250, 500],
  meals: [{ scheduleId: 'almoco', label: 'Almoço', time: '12:30', dueAtUtc: '2026-12-17T15:30:00.000Z' }],
  hideDetails: false,
  updatedAtUtc: '2026-12-17T14:00:00.000Z',
};

let ouvintes: Map<string, Listener[]>;
let showNotification: ReturnType<typeof vi.fn>;
let openWindow: ReturnType<typeof vi.fn>;
let matchAll: ReturnType<typeof vi.fn>;
let abas: ClienteFalso[];
let fetchFalso: ReturnType<typeof vi.fn>;
let fila: EventQueueDB;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  ouvintes = new Map();
  abas = [];
  showNotification = vi.fn(() => Promise.resolve());
  openWindow = vi.fn(() => Promise.resolve(null));
  matchAll = vi.fn(() => Promise.resolve(abas));
  fetchFalso = vi.fn(() => Promise.reject(new Error('sem rede')));
  vi.stubGlobal('self', {
    __WB_MANIFEST: [],
    addEventListener: (type: string, listener: Listener) => {
      ouvintes.set(type, [...(ouvintes.get(type) ?? []), listener]);
    },
    skipWaiting: vi.fn(() => Promise.resolve()),
    clients: { claim: vi.fn(() => Promise.resolve()), matchAll, openWindow },
    registration: { scope: 'https://rotina.example/', showNotification, getNotifications: vi.fn(() => Promise.resolve([])) },
    location: { origin: 'https://rotina.example', href: 'https://rotina.example/sw.js' },
  });
  vi.stubGlobal('fetch', fetchFalso);
  fila = new EventQueueDB(EVENT_QUEUE_DB_NAME);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await fila.delete();
});

async function carregarSw(): Promise<void> {
  await import(/* @vite-ignore */ SW_MODULE);
}

function aba(url = 'https://rotina.example/'): ClienteFalso {
  const c: ClienteFalso = {
    url,
    type: 'window',
    focused: false,
    focus: vi.fn(() => Promise.resolve(c)),
    navigate: vi.fn(() => Promise.resolve(c)),
    postMessage: vi.fn(),
  };
  abas.push(c);
  return c;
}

/** Dispara o `notificationclick` e espera tudo o que o SW pôs em `waitUntil`. */
async function tocar(action: string, data: DayNotificationState | undefined = ESTADO, tag = DAY_NOTIFICATION_TAG): Promise<void> {
  await carregarSw();
  const promessas: Promise<unknown>[] = [];
  const evento = {
    action,
    notification: { tag, data, title: '', body: '', close: vi.fn() },
    waitUntil: vi.fn((p: Promise<unknown>) => {
      promessas.push(p);
    }),
  };
  for (const listener of ouvintes.get('notificationclick') ?? []) listener(evento);
  await Promise.allSettled(promessas);
}

describe('revisão 5: toque no texto com uma aba aberta', () => {
  it('manda "rotina:open" (Água) para a aba antes de focá-la, sem navigate()', async () => {
    const c = aba();
    const ordem: string[] = [];
    c.postMessage.mockImplementation(() => ordem.push('postMessage'));
    c.focus.mockImplementation(() => {
      ordem.push('focus');
      return Promise.resolve(c);
    });
    await tocar('');
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'rotina:open', target: 'agua' });
    expect(ordem).toEqual(['postMessage', 'focus']);
    expect(c.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
});

describe('revisão 5: fallback na notificação do dia', () => {
  it('data inválido num botão conhecido ⇒ abre o app em Água, sem gravar nada', async () => {
    await tocar('water:250', { foo: 1 } as unknown as DayNotificationState);
    expect(openWindow).toHaveBeenCalledTimes(1);
    const url = new URL(String(openWindow.mock.calls[0]?.[0]), 'https://rotina.example/');
    expect(url.searchParams.get('abrir')).toBe('agua');
    expect(await fila.events.count()).toBe(0);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('botão desconhecido ⇒ com uma aba aberta, avisa e foca em Água', async () => {
    const c = aba();
    await tocar('water:abc');
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'rotina:open', target: 'agua' });
    expect(c.focus).toHaveBeenCalled();
    expect(await fila.events.count()).toBe(0);
  });

  it('outra tag: nada muda (não abre, não foca, não grava)', async () => {
    const c = aba();
    await tocar('water:abc', ESTADO, 'outra-coisa');
    await tocar('', ESTADO, 'outra-coisa');
    expect(openWindow).not.toHaveBeenCalled();
    expect(c.focus).not.toHaveBeenCalled();
    expect(c.postMessage).not.toHaveBeenCalled();
    expect(await fila.events.count()).toBe(0);
  });
});

describe('revisão 5: showNotification falha', () => {
  it('o evento fica na fila e as abas são avisadas mesmo assim', async () => {
    const c = aba();
    showNotification.mockImplementation(() => Promise.reject(new Error('falhou')));
    await tocar('water:250');
    expect(await fila.events.count()).toBe(1);
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'rotina:events-queued' });
  });
});
