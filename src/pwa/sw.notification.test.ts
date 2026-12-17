import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_QUEUE_DB_NAME, EventQueueDB } from '../data/event-queue';
import {
  applyNotificationAction,
  buildDayNotification,
  DAY_NOTIFICATION_TAG,
  PRIVATE_NOTIFICATION_TITLE,
  type DayNotificationState,
  type NotificationAction,
} from '../domain/day-notification';

/**
 * T-324 (H21/H22, D3-12): `notificationclick` no service worker.
 * Testado pela entrada do SW (`src/pwa/sw.ts`), com o mesmo `self` falso do
 * `sw.test.ts` (fakes de `self.registration`, `self.clients` e `showNotification`) e o
 * Workbox simulado. A fila é a de verdade (`EventQueueDB`, com fake-indexeddb), no
 * nome padrão `rotina-saudavel-eventos`, que é o que o SW abre.
 * Contrato assumido:
 * - Botão ("water:250", "meal_eaten:<id>", "meal_later:<id>") da notificação do dia
 *   (`tag` = DAY_NOTIFICATION_TAG): o trabalho vai em `event.waitUntil`; grava o evento
 *   na fila (id único, instante do toque, fuso do estado) ANTES de mostrar a
 *   notificação de novo com `buildDayNotification(applyNotificationAction(...))`
 *   (mesma `tag`, `silent`); avisa as abas abertas com `{ type: 'rotina:events-queued' }`;
 *   não abre nem foca o app.
 * - Toque no texto (`action` vazio): foca uma aba aberta ou abre `?abrir=agua`; não
 *   grava nada na fila.
 * - Ação desconhecida ou de outra notificação: nada na fila.
 * - Nenhuma requisição de rede.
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
/** 12:20 em São Paulo: o almoço das 12:30 está a 10 min. */
const PERTO_DO_ALMOCO = '2026-12-17T15:20:00.000Z';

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

function esperado(state: DayNotificationState, action: NotificationAction, nowUtc = AGORA) {
  return buildDayNotification(applyNotificationAction(state, action, nowUtc), nowUtc);
}

function mostrada(): { title: string; options: Record<string, unknown> } {
  const chamada = showNotification.mock.calls.at(-1) as [string, Record<string, unknown>] | undefined;
  if (!chamada) throw new Error('a notificação não foi mostrada de novo');
  return { title: chamada[0], options: chamada[1] };
}

describe('SW: botão de água', () => {
  it('"+250 ml" grava o evento na fila, com o instante do toque e o fuso do estado', async () => {
    await tocar('water:250');
    const eventos = await fila.events.toArray();
    expect(eventos).toEqual([
      expect.objectContaining({ type: 'water', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: SP, id: expect.any(String) }),
    ]);
  });

  it('aceite H21: com 1.250 ml, "+250 ml" mostra "Água hoje: 1.500 de 2.000 ml"', async () => {
    await tocar('water:250');
    expect(mostrada().title).toBe('Água hoje: 1.500 de 2.000 ml');
  });

  it('a notificação nova é a do domínio: mesma tag, silenciosa, botões e estado atualizado', async () => {
    await tocar('water:250');
    const conteudo = esperado(ESTADO, { type: 'water', amountMl: 250 });
    const { options } = mostrada();
    expect(options).toMatchObject({ tag: DAY_NOTIFICATION_TAG, silent: true, body: conteudo.body, actions: conteudo.actions });
    expect(options.data).toMatchObject({ waterTotalMl: 1500, updatedAtUtc: AGORA });
  });

  it('não vibra, não toca de novo e não exige interação', async () => {
    await tocar('water:250');
    const { options } = mostrada();
    expect(options.renotify).not.toBe(true);
    expect(options.requireInteraction).not.toBe(true);
    expect(options.vibrate).toBeUndefined();
  });

  it('"+500 ml" grava 500', async () => {
    await tocar('water:500');
    expect((await fila.events.toArray()).map((e) => (e.type === 'water' ? e.amountMl : null))).toEqual([500]);
  });

  it('o evento já está na fila quando a notificação muda', async () => {
    let naFila = -1;
    showNotification.mockImplementation(async () => {
      naFila = await fila.events.count();
    });
    await tocar('water:250');
    expect(naFila).toBe(1);
  });

  it('dois toques ⇒ dois eventos (ids diferentes)', async () => {
    await tocar('water:250');
    await tocar('water:250', mostrada().options.data as DayNotificationState);
    const ids = (await fila.events.toArray()).map((e) => e.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('não abre nem foca o app', async () => {
    const c = aba();
    await tocar('water:250');
    expect(openWindow).not.toHaveBeenCalled();
    expect(c.focus).not.toHaveBeenCalled();
  });

  it('avisa as abas abertas que há eventos na fila', async () => {
    const c = aba();
    await tocar('water:250');
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'rotina:events-queued' });
  });

  it('virada do dia: estado de ontem com 1.750 ml ⇒ o toque conta no dia novo (250 ml)', async () => {
    await tocar('water:250', { ...ESTADO, localDate: '2026-12-16', waterTotalMl: 1750, meals: [] });
    expect(mostrada().title).toBe('Água hoje: 250 de 2.000 ml');
    expect(mostrada().options.data).toMatchObject({ localDate: '2026-12-17', waterTotalMl: 250 });
  });

  it('com "esconder detalhes", a notificação nova continua só "Rotina"', async () => {
    await tocar('water:250', { ...ESTADO, hideDetails: true });
    expect(mostrada().title).toBe(PRIVATE_NOTIFICATION_TITLE);
  });
});

describe('SW: botões da refeição', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date(PERTO_DO_ALMOCO));
  });

  it('"Já comi" grava meal_eaten com o id da refeição', async () => {
    await tocar('meal_eaten:almoco');
    expect(await fila.events.toArray()).toEqual([
      expect.objectContaining({ type: 'meal_eaten', scheduleId: 'almoco', occurredAtUtc: PERTO_DO_ALMOCO, timeZoneId: SP }),
    ]);
  });

  it('"Já comi" troca a notificação de volta para a água', async () => {
    await tocar('meal_eaten:almoco');
    expect(mostrada().title).toBe(esperado(ESTADO, { type: 'meal_eaten', scheduleId: 'almoco' }, PERTO_DO_ALMOCO).title);
    expect(mostrada().title).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('"Mais tarde" grava meal_later com o id da refeição', async () => {
    await tocar('meal_later:almoco');
    expect(await fila.events.toArray()).toEqual([expect.objectContaining({ type: 'meal_later', scheduleId: 'almoco' })]);
  });

  it('"Mais tarde" não abre o app e avisa as abas', async () => {
    const c = aba();
    await tocar('meal_later:almoco');
    expect(openWindow).not.toHaveBeenCalled();
    expect(c.focus).not.toHaveBeenCalled();
    expect(c.postMessage).toHaveBeenCalledWith({ type: 'rotina:events-queued' });
  });
});

describe('SW: toque no texto da notificação', () => {
  it('sem aba aberta, abre o app em Água (?abrir=agua)', async () => {
    await tocar('');
    expect(openWindow).toHaveBeenCalledTimes(1);
    const url = new URL(String(openWindow.mock.calls[0]?.[0]), 'https://rotina.example/');
    expect(url.searchParams.get('abrir')).toBe('agua');
  });

  it('a URL aberta é do próprio app (mesma origem) e não leva dado pessoal', async () => {
    await tocar('');
    const url = new URL(String(openWindow.mock.calls[0]?.[0]), 'https://rotina.example/');
    expect(url.origin).toBe('https://rotina.example');
    expect([...url.searchParams.keys()]).toEqual(['abrir']);
  });

  it('com uma aba aberta, foca essa aba em vez de abrir outra', async () => {
    const c = aba();
    await tocar('');
    expect(c.focus).toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('não grava nada na fila', async () => {
    await tocar('');
    expect(openWindow).toHaveBeenCalled();
    expect(await fila.events.count()).toBe(0);
  });
});

describe('SW: toques que não são da notificação do dia', () => {
  it('ação desconhecida ("water:abc") não grava nada', async () => {
    await tocar('water:abc');
    expect(await fila.events.count()).toBe(0);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('outra notificação (outra tag) não grava nada', async () => {
    await tocar('water:250', ESTADO, 'outra-coisa');
    expect(await fila.events.count()).toBe(0);
  });
});

describe('SW: nada de rede', () => {
  it('tocar os botões e o texto não faz nenhuma requisição', async () => {
    await tocar('water:250');
    await tocar('meal_eaten:almoco');
    await tocar('');
    expect(showNotification).toHaveBeenCalled();
    expect(fetchFalso).not.toHaveBeenCalled();
  });
});
