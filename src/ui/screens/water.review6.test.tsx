// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { DAY_NOTIFICATION_TAG } from '../../domain/day-notification';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { WaterScreen } from './water';

/**
 * Revisão da onda 6 (Água):
 * - item 1: com a notificação ligada, "Tirar da barra de notificações" grava
 *   `enabled: false` (mantendo `amountsMl` e `hideDetails`) e fecha a notificação.
 * - item 5: o registro rápido consolida a fila (`syncDayNotification`) antes de mostrar de novo.
 * - item 6: o caminho do Android avisa que pode variar conforme o fabricante.
 */

const HOJE = '2026-12-17';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '11:55', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;
let fechar: ReturnType<typeof vi.fn>;
let getNotifications: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-agua-r6-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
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

function android(resposta: NotificationPermission = 'granted', permission: NotificationPermission = 'granted'): void {
  const falsa: Record<string, unknown> = { permission, maxActions: 2 };
  falsa.requestPermission = vi.fn(() => {
    falsa.permission = resposta;
    return Promise.resolve(resposta);
  });
  vi.stubGlobal('Notification', falsa);
  fechar = vi.fn();
  getNotifications = vi.fn(() => Promise.resolve([{ tag: DAY_NOTIFICATION_TAG, close: fechar }]));
  const registro = { showNotification: vi.fn(() => Promise.resolve()), getNotifications };
  const sw = Object.assign(new EventTarget(), { ready: Promise.resolve(registro) });
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true, writable: true });
}

function regiao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /barra de notificações/i });
}

async function preferencias() {
  return (await db.profile.get('singleton'))?.dayNotification;
}

describe('Água (revisão 6): tirar a notificação da barra', () => {
  it('com a notificação ligada, mostra "Tirar da barra de notificações"', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [300, 750], hideDetails: false } });
    android();
    render(<WaterScreen data={data} />);
    expect(await within(await regiao()).findByRole('button', { name: /tirar da barra de notificações/i })).toBeTruthy();
  });

  it('tocar grava enabled: false mantendo os botões e "esconder detalhes", e fecha a notificação', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [300, 750], hideDetails: false } });
    android();
    render(<WaterScreen data={data} />);
    fireEvent.click(await within(await regiao()).findByRole('button', { name: /tirar da barra de notificações/i }));
    await waitFor(async () => expect(await preferencias()).toEqual({ enabled: false, amountsMl: [300, 750], hideDetails: false }));
    await waitFor(() => expect(fechar).toHaveBeenCalled());
    expect(getNotifications).toHaveBeenCalledWith({ tag: DAY_NOTIFICATION_TAG });
  });

  it('depois de tirar, o botão de tirar some e o de ligar continua', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: true } });
    android();
    render(<WaterScreen data={data} />);
    const r = await regiao();
    fireEvent.click(await within(r).findByRole('button', { name: /tirar da barra de notificações/i }));
    await waitFor(() => expect(within(r).queryByRole('button', { name: /tirar da barra/i })).toBeNull());
    expect(within(r).getByRole('button', { name: /mostrar na barra de notificações/i })).toBeTruthy();
  });

  it('depois de ligar pelo botão, aparece "Tirar da barra de notificações"', async () => {
    android();
    render(<WaterScreen data={data} />);
    const r = await regiao();
    fireEvent.click(await within(r).findByRole('button', { name: /mostrar na barra de notificações/i }));
    expect(await within(r).findByRole('button', { name: /tirar da barra de notificações/i })).toBeTruthy();
  });
});

describe('Água (revisão 6): registro rápido consolida a fila', () => {
  it('registrar pela tela chama a consolidação da fila de eventos', async () => {
    await data.water.saveConfig(
      { start: '08:00', end: '22:00', intervalMinutes: 120 },
      { suggestedAmountMl: 250, quickAmountsMl: [150, 250], dailyGoalMl: 2000 },
      FUSO,
      '2026-12-01',
    );
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: true } });
    android();
    const consolidar = vi.spyOn(data.events, 'consolidate');
    render(<WaterScreen data={data} />);
    fireEvent.click(await screen.findByRole('button', { name: /registrar 250 ml/i }));
    await waitFor(() => expect(consolidar).toHaveBeenCalled());
  });
});

describe('Água (revisão 6): caminho do Android', () => {
  it('a mensagem de permissão negada avisa que o caminho varia conforme o fabricante', async () => {
    android('denied', 'default');
    render(<WaterScreen data={data} />);
    const r = await regiao();
    fireEvent.click(await within(r).findByRole('button', { name: /mostrar na barra de notificações/i }));
    const aviso = await within(r).findByRole('alert');
    expect(aviso.textContent ?? '').toContain('(o caminho pode variar conforme o fabricante)');
  });
});
