import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * T-322 (D3-11): service worker escrito por nós (`src/pwa/sw.ts`, modo
 * `injectManifest`). Ele repete o que o `generateSW` fazia:
 * - `precacheAndRoute(self.__WB_MANIFEST)` e `cleanupOutdatedCaches()`;
 * - fallback de navegação: `NavigationRoute` com `createHandlerBoundToURL(…index.html)`;
 * - `message` `{ type: 'SKIP_WAITING' }` ⇒ `self.skipWaiting()` (é o que o "Atualizar"
 *   do H1 manda, via `updateSW(true)` do workbox-window). Fora disso, nunca
 *   `skipWaiting` sozinho (registerType 'prompt').
 * - Um `notificationclick` registrado (o conteúdo vem no T-324).
 * Testado por unidade com um `self` falso e o Workbox simulado: o módulo roda no
 * import, então cada teste reimporta com `vi.resetModules()`.
 * Nada de rede: o SW não chama `fetch` por conta própria.
 */

const workbox = vi.hoisted(() => {
  const handler = { tipo: 'handler-index' };
  return {
    handler,
    precacheAndRoute: vi.fn(),
    cleanupOutdatedCaches: vi.fn(),
    createHandlerBoundToURL: vi.fn((_url: string) => handler),
    registerRoute: vi.fn(),
    NavigationRoute: vi.fn(function NavigationRoute(this: { handler: unknown; options: unknown }, h: unknown, options?: unknown) {
      this.handler = h;
      this.options = options;
    }),
  };
});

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

interface SelfFalso {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  addEventListener: (type: string, listener: Listener) => void;
  skipWaiting: ReturnType<typeof vi.fn>;
  clients: { claim: ReturnType<typeof vi.fn>; matchAll: ReturnType<typeof vi.fn>; openWindow: ReturnType<typeof vi.fn> };
  registration: { showNotification: ReturnType<typeof vi.fn>; getNotifications: ReturnType<typeof vi.fn> };
  location: { origin: string; href: string };
}

const MANIFESTO = [
  { url: 'index.html', revision: 'abc123' },
  { url: 'assets/index-xyz.js', revision: null },
];

/** O caminho fica numa variável: o arquivo nasce no T-322 e o typecheck não pode depender dele antes. */
const SW_MODULE = './sw';

let ouvintes: Map<string, Listener[]>;
let selfFalso: SelfFalso;
let fetchFalso: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  ouvintes = new Map();
  selfFalso = {
    __WB_MANIFEST: MANIFESTO,
    addEventListener: (type, listener) => {
      ouvintes.set(type, [...(ouvintes.get(type) ?? []), listener]);
    },
    skipWaiting: vi.fn(() => Promise.resolve()),
    clients: {
      claim: vi.fn(() => Promise.resolve()),
      matchAll: vi.fn(() => Promise.resolve([])),
      openWindow: vi.fn(() => Promise.resolve(null)),
    },
    registration: {
      showNotification: vi.fn(() => Promise.resolve()),
      getNotifications: vi.fn(() => Promise.resolve([])),
    },
    location: { origin: 'https://rotina.example', href: 'https://rotina.example/sw.js' },
  };
  fetchFalso = vi.fn(() => Promise.reject(new Error('sem rede')));
  vi.stubGlobal('self', selfFalso);
  vi.stubGlobal('fetch', fetchFalso);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function carregarSw(): Promise<void> {
  await import(/* @vite-ignore */ SW_MODULE);
}

function disparar(type: string, event: unknown): void {
  for (const listener of ouvintes.get(type) ?? []) listener(event);
}

function mensagem(data: unknown) {
  return { data, waitUntil: vi.fn(), ports: [], source: null };
}

describe('sw.ts: precache e limpeza', () => {
  it('precacheia o manifesto injetado pelo build (self.__WB_MANIFEST)', async () => {
    await carregarSw();
    expect(workbox.precacheAndRoute).toHaveBeenCalledTimes(1);
    expect(workbox.precacheAndRoute.mock.calls[0]?.[0]).toBe(MANIFESTO);
  });

  it('limpa os caches de versões antigas', async () => {
    await carregarSw();
    expect(workbox.cleanupOutdatedCaches).toHaveBeenCalledTimes(1);
  });
});

describe('sw.ts: fallback de navegação', () => {
  it('as navegações são respondidas com o index.html precacheado', async () => {
    await carregarSw();
    expect(workbox.createHandlerBoundToURL).toHaveBeenCalledTimes(1);
    expect(workbox.createHandlerBoundToURL.mock.calls[0]?.[0]).toMatch(/(^|\/)index\.html$/);
  });

  it('registra uma NavigationRoute com esse handler', async () => {
    await carregarSw();
    expect(workbox.NavigationRoute).toHaveBeenCalledTimes(1);
    expect(workbox.NavigationRoute.mock.calls[0]?.[0]).toBe(workbox.handler);
    const rota: unknown = workbox.registerRoute.mock.calls[0]?.[0];
    expect(rota).toBeInstanceOf(workbox.NavigationRoute);
  });
});

describe('sw.ts: atualização sob demanda (H1)', () => {
  it('a mensagem SKIP_WAITING ativa a versão nova', async () => {
    await carregarSw();
    disparar('message', mensagem({ type: 'SKIP_WAITING' }));
    expect(selfFalso.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('outras mensagens não ativam a versão nova', async () => {
    await carregarSw();
    expect(ouvintes.get('message')?.length ?? 0).toBeGreaterThan(0);
    disparar('message', mensagem({ type: 'OUTRA_COISA' }));
    disparar('message', mensagem('SKIP_WAITING'));
    expect(selfFalso.skipWaiting).not.toHaveBeenCalled();
  });

  it('mensagem sem dados não quebra nem ativa a versão nova', async () => {
    await carregarSw();
    expect(ouvintes.get('message')?.length ?? 0).toBeGreaterThan(0);
    expect(() => disparar('message', mensagem(null))).not.toThrow();
    expect(() => disparar('message', mensagem(undefined))).not.toThrow();
    expect(selfFalso.skipWaiting).not.toHaveBeenCalled();
  });

  it('carregar e instalar não ativam sozinhos a versão nova (registerType "prompt")', async () => {
    await carregarSw();
    disparar('install', { waitUntil: vi.fn() });
    expect(selfFalso.skipWaiting).not.toHaveBeenCalled();
  });
});

describe('sw.ts: notificationclick', () => {
  it('registra um ouvinte de notificationclick', async () => {
    await carregarSw();
    expect(ouvintes.get('notificationclick')?.length ?? 0).toBeGreaterThan(0);
  });

  it('um toque na notificação não lança', async () => {
    await carregarSw();
    expect(ouvintes.get('notificationclick')?.length ?? 0).toBeGreaterThan(0);
    const evento = {
      action: '',
      notification: { tag: 'rotina-dia', data: undefined, close: vi.fn() },
      waitUntil: vi.fn(),
    };
    expect(() => disparar('notificationclick', evento)).not.toThrow();
  });
});

describe('sw.ts: nada de rede', () => {
  it('carregar o SW e tratar os eventos não faz nenhuma requisição', async () => {
    await carregarSw();
    disparar('message', mensagem({ type: 'SKIP_WAITING' }));
    disparar('notificationclick', { action: '', notification: { tag: 'x', close: vi.fn() }, waitUntil: vi.fn() });
    expect(ouvintes.size).toBeGreaterThan(0);
    expect(fetchFalso).not.toHaveBeenCalled();
  });
});
