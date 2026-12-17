// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { DEFAULT_MEAL_REMINDERS_MINUTES } from '../../domain/meal-schedule';
import type { MealType } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalTime } from '../../domain/types';
import { MealAdjust } from './meal-adjust';

/**
 * Revisão da onda 6, item 4: a janela de ±60 min de "Ajustar refeições" é recalculada
 * ao abrir e a cada minuto enquanto o treino está na tela.
 */

const HOJE = '2026-12-17';
const FUSO = deviceTimeZone();

let db: RotinaDB;
let data: DataLayer;

function relogio(hhmm: LocalTime): void {
  vi.setSystemTime(new Date(localToUtc(HOJE, hhmm, FUSO).utc));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  relogio('12:20');
  db = new RotinaDB(`teste-ajuste-r6-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

async function horario(label: string, mealType: MealType, hhmm: LocalTime): Promise<void> {
  await data.mealSchedule.save(
    { mealType, label, plannedItems: [], remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES], rule: { type: 'daily', times: [hhmm] } },
    '2026-12-01T12:00:00.000Z',
  );
}

describe('MealAdjust (revisão 6): a janela anda com o relógio', () => {
  it('uma refeição que entra na janela enquanto o treino está na tela faz o botão aparecer', async () => {
    relogio('11:00');
    await horario('Almoço', 'lunch', '12:30');
    render(<MealAdjust data={data} sessionId="s1" />);
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('button', { name: /ajustar refeições/i })).toBeNull();

    relogio('11:31');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await screen.findByRole('button', { name: /ajustar refeições/i })).toBeTruthy();
  });

  it('ao abrir, inclui a refeição que entrou na janela depois da montagem', async () => {
    await horario('Almoço', 'lunch', '12:30');
    await horario('Lanche', 'snack', '13:30');
    render(<MealAdjust data={data} sessionId="s1" />);
    const botao = await screen.findByRole('button', { name: /ajustar refeições/i });

    relogio('12:35');
    fireEvent.click(botao);
    const regiao = await screen.findByRole('region', { name: /refeições do horário/i });
    await waitFor(() => expect(within(regiao).getByRole('group', { name: /lanche/i })).toBeTruthy());
  });
});
