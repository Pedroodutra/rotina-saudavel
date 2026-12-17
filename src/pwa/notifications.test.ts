import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDayNotification, DAY_NOTIFICATION_TAG, type DayNotificationState } from '../domain/day-notification';

/**
 * T-324 (H21/H22): lado da página da notificação do dia (`src/pwa/notifications.ts`).
 * Fakes: `Notification` (permissão, `maxActions`, `requestPermission`) e
 * `navigator.serviceWorker` (um EventTarget com `ready` ⇒ registro falso com
 * `showNotification`/`getNotifications`). Contrato assumido:
 * - `notificationSupport()`: sem `Notification` ou sem service worker ⇒ 'unsupported';
 *   `Notification.maxActions` ≥ 2 (Android/Chrome) ⇒ 'supported'; ausente ou < 2
 *   (iPhone) ⇒ 'no_actions'.
 * - `requestNotificationPermission()` só pede quando chamada (nada no import) e devolve o
 *   que o navegador respondeu; sem suporte ⇒ 'denied', sem lançar.
 * - `showDayNotification(estado, agora)` usa `buildDayNotification`: título, corpo,
 *   botões, `tag` fixa, `silent: true` e o estado em `data`. Sem permissão ou sem
 *   suporte ⇒ não faz nada e não lança.
 * - `closeDayNotification()` fecha só as notificações da `tag` do dia.
 * - `listenToServiceWorker(cb)` chama `cb` a cada `{ type: 'rotina:events-queued' }` e
 *   devolve a função que para de ouvir. Sem service worker ⇒ função vazia.
 * - Nenhuma requisição de rede.
 */

const SP = 'America/Sao_Paulo';
const AGORA = '2026-12-17T14:55:00.000Z';
const ESTADO: DayNotificationState = {
  version: 1,
  localDate: '2026-12-17',
  timeZoneId: SP,
  waterTotalMl: 1250,
  waterGoalMl: 2000,
  amountsMl: [250, 500],
  meals: [],
  pendingLine: 'Faltam: 750 ml de água',
  hideDetails: false,
  updatedAtUtc: AGORA,
};

interface NotificacaoFalsa {
  tag: string;
  close: ReturnType<typeof vi.fn>;
}

let showNotification: ReturnType<typeof vi.fn>;
let getNotifications: ReturnType<typeof vi.fn>;
let requestPermission: ReturnType<typeof vi.fn>;
let swFalso: EventTarget & { ready: Promise<unknown> };
let abertas: NotificacaoFalsa[];
let fetchFalso: ReturnType<typeof vi.fn>;

function notificacao(tag: string): NotificacaoFalsa {
  return { tag, close: vi.fn() };
}

function instalar(opcoes: { permission?: NotificationPermission; maxActions?: number | undefined; semNotification?: boolean; semSw?: boolean } = {}): void {
  const { permission = 'granted', semNotification = false, semSw = false } = opcoes;
  const maxActions = 'maxActions' in opcoes ? opcoes.maxActions : 2;
  if (!semNotification) {
    const N: Record<string, unknown> = { permission, requestPermission };
    if (maxActions !== undefined) N.maxActions = maxActions;
    vi.stubGlobal('Notification', N);
  }
  const registro = { showNotification, getNotifications };
  swFalso = Object.assign(new EventTarget(), { ready: Promise.resolve(registro) });
  vi.stubGlobal('navigator', semSw ? {} : { serviceWorker: swFalso });
}

beforeEach(() => {
  vi.resetModules();
  abertas = [];
  showNotification = vi.fn(() => Promise.resolve());
  getNotifications = vi.fn(() => Promise.resolve(abertas));
  requestPermission = vi.fn(() => Promise.resolve('granted'));
  fetchFalso = vi.fn(() => Promise.reject(new Error('sem rede')));
  vi.stubGlobal('fetch', fetchFalso);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function modulo() {
  return import('./notifications');
}

describe('notificationSupport', () => {
  it('Android/Chrome (maxActions = 2) ⇒ "supported"', async () => {
    instalar({ maxActions: 2 });
    expect((await modulo()).notificationSupport()).toBe('supported');
  });

  it('iPhone (sem maxActions) ⇒ "no_actions"', async () => {
    instalar({ maxActions: undefined });
    expect((await modulo()).notificationSupport()).toBe('no_actions');
  });

  it('maxActions = 0 ⇒ "no_actions"', async () => {
    instalar({ maxActions: 0 });
    expect((await modulo()).notificationSupport()).toBe('no_actions');
  });

  it('sem a API Notification ⇒ "unsupported"', async () => {
    instalar({ semNotification: true });
    expect((await modulo()).notificationSupport()).toBe('unsupported');
  });

  it('sem service worker ⇒ "unsupported"', async () => {
    instalar({ semSw: true });
    expect((await modulo()).notificationSupport()).toBe('unsupported');
  });
});

describe('requestNotificationPermission', () => {
  it('importar o módulo não pede permissão (só um toque pede)', async () => {
    instalar({ permission: 'default' });
    await modulo();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('pede uma vez e devolve "granted"', async () => {
    instalar({ permission: 'default' });
    expect(await (await modulo()).requestNotificationPermission()).toBe('granted');
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it('devolve "denied" quando a pessoa recusa', async () => {
    instalar({ permission: 'default' });
    requestPermission.mockResolvedValue('denied');
    expect(await (await modulo()).requestNotificationPermission()).toBe('denied');
  });

  it('sem suporte ⇒ "denied", sem lançar', async () => {
    instalar({ semNotification: true });
    expect(await (await modulo()).requestNotificationPermission()).toBe('denied');
  });
});

describe('showDayNotification', () => {
  it('mostra o conteúdo do domínio pelo registro do service worker', async () => {
    instalar();
    await (await modulo()).showDayNotification(ESTADO, AGORA);
    const conteudo = buildDayNotification(ESTADO, AGORA);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith(
      conteudo.title,
      expect.objectContaining({ body: conteudo.body, actions: conteudo.actions, tag: DAY_NOTIFICATION_TAG, silent: true, data: ESTADO }),
    );
  });

  it('o título é o total do dia ("Água hoje: 1.250 de 2.000 ml")', async () => {
    instalar();
    await (await modulo()).showDayNotification(ESTADO, AGORA);
    expect(showNotification.mock.calls[0]?.[0]).toBe('Água hoje: 1.250 de 2.000 ml');
  });

  it('sem som de novo, sem vibração, sem exigir interação', async () => {
    instalar();
    await (await modulo()).showDayNotification(ESTADO, AGORA);
    const opcoes = showNotification.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(opcoes.renotify).not.toBe(true);
    expect(opcoes.vibrate).toBeUndefined();
    expect(opcoes.requireInteraction).not.toBe(true);
  });

  it.each(['default', 'denied'] as const)('permissão "%s" ⇒ não mostra e não lança', async (permission) => {
    instalar({ permission });
    await expect((await modulo()).showDayNotification(ESTADO, AGORA)).resolves.toBeUndefined();
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('sem service worker ⇒ não lança', async () => {
    instalar({ semSw: true });
    await expect((await modulo()).showDayNotification(ESTADO, AGORA)).resolves.toBeUndefined();
    expect(showNotification).not.toHaveBeenCalled();
  });
});

describe('closeDayNotification', () => {
  it('fecha as notificações do dia e deixa as outras', async () => {
    instalar();
    const dia = notificacao(DAY_NOTIFICATION_TAG);
    const outra = notificacao('remedio');
    abertas.push(dia, outra);
    await (await modulo()).closeDayNotification();
    expect(dia.close).toHaveBeenCalledTimes(1);
    expect(outra.close).not.toHaveBeenCalled();
  });

  it('sem service worker ⇒ não lança', async () => {
    instalar({ semSw: true });
    await expect((await modulo()).closeDayNotification()).resolves.toBeUndefined();
  });
});

describe('listenToServiceWorker', () => {
  function mensagem(data: unknown): MessageEvent {
    return new MessageEvent('message', { data });
  }

  it('o aviso "rotina:events-queued" chama o callback', async () => {
    instalar();
    const cb = vi.fn();
    (await modulo()).listenToServiceWorker(cb);
    swFalso.dispatchEvent(mensagem({ type: 'rotina:events-queued' }));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('outras mensagens não chamam o callback', async () => {
    instalar();
    const cb = vi.fn();
    (await modulo()).listenToServiceWorker(cb);
    swFalso.dispatchEvent(mensagem({ type: 'OUTRA' }));
    swFalso.dispatchEvent(mensagem(null));
    swFalso.dispatchEvent(mensagem('rotina:events-queued'));
    expect(cb).not.toHaveBeenCalled();
  });

  it('a função devolvida para de ouvir', async () => {
    instalar();
    const cb = vi.fn();
    const parar = (await modulo()).listenToServiceWorker(cb);
    parar();
    swFalso.dispatchEvent(mensagem({ type: 'rotina:events-queued' }));
    expect(cb).not.toHaveBeenCalled();
  });

  it('sem service worker ⇒ devolve uma função e não lança', async () => {
    instalar({ semSw: true });
    const parar = (await modulo()).listenToServiceWorker(vi.fn());
    expect(typeof parar).toBe('function');
    expect(() => parar()).not.toThrow();
  });
});

describe('nada de rede', () => {
  it('pedir permissão, mostrar, fechar e ouvir não fazem requisição', async () => {
    instalar();
    const m = await modulo();
    await m.requestNotificationPermission();
    await m.showDayNotification(ESTADO, AGORA);
    await m.closeDayNotification();
    m.listenToServiceWorker(vi.fn())();
    expect(showNotification).toHaveBeenCalled();
    expect(fetchFalso).not.toHaveBeenCalled();
  });
});
