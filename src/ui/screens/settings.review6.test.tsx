// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import Dexie from 'dexie';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { QueuedEvent } from '../../data/event-queue';
import { DAY_NOTIFICATION_TAG, PRIVATE_NOTIFICATION_TITLE } from '../../domain/day-notification';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { ScreenProps } from '../tabs';
import { SettingsScreen } from './settings';

/**
 * Revisão da onda 6 (Ajustes):
 * - item 2: mudar "Esconder detalhes na tela bloqueada" com a notificação ligada refaz a
 *   notificação (`syncDayNotification`) com o novo `hideDetails`.
 * - item 3: "Excluir tudo" fecha a notificação do dia antes do `reload()`, no caminho
 *   normal e no "Tentar de novo"; falha ao fechar não impede o reload.
 * - item 6: o caminho do Android avisa que pode variar conforme o fabricante.
 */
type SettingsTestProps = ScreenProps & { reload?: () => void };
const Tela = SettingsScreen as ComponentType<SettingsTestProps>;

const FUSO = deviceTimeZone();
const AGORA = localToUtc('2026-12-17', '11:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;
let showNotification: ReturnType<typeof vi.fn>;
let fechar: ReturnType<typeof vi.fn>;
let getNotifications: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  db = new RotinaDB(`teste-ajustes-r6-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true, writable: true });

  vi.stubGlobal('Notification', { permission: 'granted', maxActions: 2, requestPermission: vi.fn() });
  showNotification = vi.fn(() => Promise.resolve());
  fechar = vi.fn();
  getNotifications = vi.fn(() => Promise.resolve([{ tag: DAY_NOTIFICATION_TAG, close: fechar }]));
  const registro = { showNotification, getNotifications };
  const sw = Object.assign(new EventTarget(), { ready: Promise.resolve(registro) });
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true, writable: true });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'serviceWorker', { value: undefined, configurable: true, writable: true });
  await db.delete();
  await data.eventQueue.delete();
});

function caixaPrivacidade(): Promise<HTMLInputElement> {
  return screen.findByRole('checkbox', { name: /esconder detalhes na tela bloqueada/i }) as Promise<HTMLInputElement>;
}

describe('Ajustes (revisão 6): privacidade refaz a notificação', () => {
  it('com a notificação ligada, desmarcar mostra a notificação de novo, já com detalhes', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: true } });
    render(<Tela data={data} />);
    const caixa = await caixaPrivacidade();
    await waitFor(() => expect(caixa.checked).toBe(true));
    fireEvent.click(caixa);
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    const [titulo] = showNotification.mock.calls.at(-1) as [string];
    expect(titulo).not.toBe(PRIVATE_NOTIFICATION_TITLE);
    expect((await db.profile.get('singleton'))?.dayNotification?.hideDetails).toBe(false);
  });

  it('com a notificação ligada, marcar refaz a notificação como "Rotina"', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: false } });
    render(<Tela data={data} />);
    const caixa = await caixaPrivacidade();
    await waitFor(() => expect(caixa.checked).toBe(false));
    fireEvent.click(caixa);
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect((showNotification.mock.calls.at(-1) as [string])[0]).toBe(PRIVATE_NOTIFICATION_TITLE);
  });
});

describe('Ajustes (revisão 6): "Excluir tudo" fecha a notificação', () => {
  async function excluirTudo(reload: () => void): Promise<HTMLElement> {
    render(<Tela data={data} reload={reload} />);
    fireEvent.click(await screen.findByRole('button', { name: /^excluir tudo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /sim, excluir/i }));
    return screen.findByRole('region', { name: /excluir dados/i });
  }

  it('fecha a notificação do dia antes de recarregar', async () => {
    let fechadaAntes = false;
    const reload = vi.fn(() => {
      fechadaAntes = fechar.mock.calls.length > 0;
    });
    await excluirTudo(reload);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(fechadaAntes).toBe(true);
    expect(getNotifications).toHaveBeenCalledWith({ tag: DAY_NOTIFICATION_TAG });
  });

  it('"Tentar de novo" bem-sucedido também fecha a notificação antes de recarregar', async () => {
    const evento: QueuedEvent = { id: 'e1', type: 'water', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: FUSO };
    await data.eventQueue.events.put(evento);
    const fila = data.eventQueue.events;
    const original = fila.clear.bind(fila);
    let primeira = true;
    vi.spyOn(fila, 'clear').mockImplementation(() => {
      if (!primeira) return original();
      primeira = false;
      return Dexie.Promise.reject(new Error('fila bloqueada'));
    });
    let fechadaAntes = false;
    const reload = vi.fn(() => {
      fechadaAntes = fechar.mock.calls.length > 0;
    });
    const regiao = await excluirTudo(reload);
    const botao = await within(regiao).findByRole('button', { name: /^tentar de novo$/i });
    expect(fechar).not.toHaveBeenCalled();
    fireEvent.click(botao);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(fechadaAntes).toBe(true);
  });

  it('falha ao fechar a notificação não impede o reload', async () => {
    getNotifications.mockImplementation(() => Promise.reject(new Error('SW fora do ar')));
    const reload = vi.fn();
    await excluirTudo(reload);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(getNotifications).toHaveBeenCalled();
  });
});

describe('Ajustes (revisão 6): caminho do Android', () => {
  it('a explicação avisa que o caminho varia conforme o fabricante', async () => {
    render(<Tela data={data} />);
    const regiao = await screen.findByRole('region', { name: /notificação do dia/i });
    expect(regiao.textContent ?? '').toContain('(o caminho pode variar conforme o fabricante)');
  });
});
