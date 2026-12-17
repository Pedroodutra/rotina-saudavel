// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { NutritionScreen } from './nutrition';

/**
 * Revisão da onda 5 (T-320): "Adiada para HH:mm" nos horários das refeições usa o
 * fuso do perfil (o mesmo do plano), não o do aparelho. O perfil fica num fuso
 * diferente do aparelho; o almoço das 12:30 adiado 30 min mostra "Adiada para 13:00".
 */

const DISPOSITIVO = deviceTimeZone();
const PERFIL = DISPOSITIVO === 'Asia/Tokyo' ? 'America/Sao_Paulo' : 'Asia/Tokyo';
const HOJE = '2026-12-16';
const AGORA = localToUtc(HOJE, '10:00', PERFIL).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-alimentacao-rev5-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: PERFIL });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

describe('revisão 5: refeição adiada no fuso do perfil', () => {
  it('almoço das 12:30 adiado 30 min mostra "Adiada para 13:00"', async () => {
    const { id } = await data.mealSchedule.save(
      { mealType: 'lunch', label: 'Almoço', plannedItems: [], remindersMinutesBefore: [15, 5, 0], rule: { type: 'daily', times: ['12:30'] } },
      AGORA,
    );
    await data.mealSchedule.postpone(id, HOJE, { minutes: 30 }, AGORA);
    render(<NutritionScreen data={data} />);
    const secao = await screen.findByRole('region', { name: /horários das refeições/i });
    const lista = await within(secao).findByRole('list', { name: /horários cadastrados/i });
    const [item] = await within(lista).findAllByRole('listitem');
    expect(item?.textContent).toMatch(/Hoje: Adiada para 13:00/);
  });
});
