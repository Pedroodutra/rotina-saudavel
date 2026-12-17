import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Revisão da onda 5 (T-324): `listenToServiceWorker(onEventsQueued, onOpen?)`.
 * Fake: `navigator.serviceWorker` como EventTarget. Contrato:
 * - `{ type: 'rotina:open', target: 'agua' }` chama `onOpen('agua')` e não chama
 *   `onEventsQueued`.
 * - Alvo desconhecido não chama `onOpen`; sem `onOpen`, a mensagem é ignorada sem lançar.
 * - `rotina:events-queued` continua chamando só `onEventsQueued`.
 */

let swFalso: EventTarget;

beforeEach(() => {
  vi.resetModules();
  swFalso = new EventTarget();
  vi.stubGlobal('navigator', { serviceWorker: swFalso });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function mensagem(data: unknown): MessageEvent {
  return new MessageEvent('message', { data });
}

async function modulo() {
  return import('./notifications');
}

describe('listenToServiceWorker: onOpen', () => {
  it('"rotina:open" com alvo Água chama onOpen("agua"), não onEventsQueued', async () => {
    const naFila = vi.fn();
    const abrir = vi.fn();
    (await modulo()).listenToServiceWorker(naFila, abrir);
    swFalso.dispatchEvent(mensagem({ type: 'rotina:open', target: 'agua' }));
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith('agua');
    expect(naFila).not.toHaveBeenCalled();
  });

  it('alvo desconhecido não chama onOpen', async () => {
    const abrir = vi.fn();
    (await modulo()).listenToServiceWorker(vi.fn(), abrir);
    swFalso.dispatchEvent(mensagem({ type: 'rotina:open', target: 'outro' }));
    swFalso.dispatchEvent(mensagem({ type: 'rotina:open' }));
    expect(abrir).not.toHaveBeenCalled();
  });

  it('"rotina:events-queued" chama só onEventsQueued', async () => {
    const naFila = vi.fn();
    const abrir = vi.fn();
    (await modulo()).listenToServiceWorker(naFila, abrir);
    swFalso.dispatchEvent(mensagem({ type: 'rotina:events-queued' }));
    expect(naFila).toHaveBeenCalledTimes(1);
    expect(abrir).not.toHaveBeenCalled();
  });

  it('sem onOpen, "rotina:open" é ignorada sem lançar', async () => {
    const naFila = vi.fn();
    (await modulo()).listenToServiceWorker(naFila);
    expect(() => swFalso.dispatchEvent(mensagem({ type: 'rotina:open', target: 'agua' }))).not.toThrow();
    expect(naFila).not.toHaveBeenCalled();
  });

  it('a função devolvida para de ouvir também o onOpen', async () => {
    const abrir = vi.fn();
    const parar = (await modulo()).listenToServiceWorker(vi.fn(), abrir);
    parar();
    swFalso.dispatchEvent(mensagem({ type: 'rotina:open', target: 'agua' }));
    expect(abrir).not.toHaveBeenCalled();
  });
});
