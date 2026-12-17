// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import type { MealType } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { TrainingPlan, WorkoutSession } from '../../domain/training/types';
import type { LocalTime } from '../../domain/types';
import { DaySummaryPanel } from '../components/day-summary-panel';
import { TrainingScreen } from './training';

/**
 * T-321 (H23): refeição durante o treino, pela tela de Treino.
 * Contrato de UI assumido:
 * - Com uma sessão em andamento, a tela mostra o `MealAdjust` dessa sessão (botão
 *   "Ajustar refeições") quando há refeição do horário. Sem sessão, ou sem refeição do
 *   horário, nada aparece (os testes antigos de Treino não têm horários de refeição).
 * - Não precisa de prop nova: o componente só aparece com dados de refeição.
 * - Aceite H23 ponta a ponta: "Deixar para depois" no Treino ⇒ o painel "Hoje" mostra
 *   "Almoço · depois do treino".
 */

const HOJE = '2026-12-17';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:20', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-treino-refeicao-${crypto.randomUUID()}`);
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

const PLANO: TrainingPlan = {
  id: 'plano-ab',
  name: 'AB',
  revision: 1,
  days: [
    { id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 1, repMin: 10, repMax: 10, restSeconds: 90 }] },
    { id: 'dia-b', label: 'B', exercises: [{ exerciseId: 'cat-flexao-de-bracos', plannedSets: 1, repMin: 10, repMax: 10, restSeconds: 90 }] },
  ],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

async function preparar(): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(PLANO);
}

async function horario(label: string, mealType: MealType, hhmm: LocalTime): Promise<MealSchedule> {
  return data.mealSchedule.save(
    { mealType, label, plannedItems: [], remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES], rule: { type: 'daily', times: [hhmm] } },
    '2026-12-01T12:00:00.000Z',
  );
}

async function sessaoAtual(): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.where('status').equals('in_progress').first();
}

async function iniciar(): Promise<WorkoutSession> {
  render(<TrainingScreen data={data} />);
  const regiao = await screen.findByRole('region', { name: /próxima sessão/i });
  fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
  let sessao: WorkoutSession | undefined;
  await waitFor(async () => {
    sessao = await sessaoAtual();
    expect(sessao).toBeDefined();
  });
  if (!sessao) throw new Error('sessão não iniciada');
  return sessao;
}

async function semAjuste(): Promise<void> {
  await new Promise((r) => setTimeout(r, 150));
  expect(screen.queryByRole('button', { name: /ajustar refeições/i })).toBeNull();
}

describe('Treino: refeições do horário durante a sessão', () => {
  it('com o almoço às 12:30, a sessão em andamento mostra "Ajustar refeições"', async () => {
    await preparar();
    await horario('Almoço', 'lunch', '12:30');
    await iniciar();
    expect(await screen.findByRole('button', { name: /^ajustar refeições/i })).toBeTruthy();
  });

  it('antes de iniciar o treino, "Ajustar refeições" não aparece', async () => {
    await preparar();
    await horario('Almoço', 'lunch', '12:30');
    render(<TrainingScreen data={data} />);
    await screen.findByRole('region', { name: /próxima sessão/i });
    await semAjuste();
  });

  it('sem horários de refeição, a sessão fica como antes', async () => {
    await preparar();
    await iniciar();
    await screen.findByRole('button', { name: /registrar série/i });
    await semAjuste();
  });

  it('"Deixar para depois" adia o almoço para o fim da sessão em andamento', async () => {
    await preparar();
    const almoco = await horario('Almoço', 'lunch', '12:30');
    const sessao = await iniciar();
    fireEvent.click(await screen.findByRole('button', { name: /^ajustar refeições/i }));
    const regiao = await screen.findByRole('region', { name: /refeições do horário/i });
    fireEvent.click(within(within(regiao).getByRole('group', { name: /^almoço/i })).getByRole('button', { name: /^deixar para depois$/i }));
    await waitFor(async () => {
      expect(await db.mealDayStatus.toArray()).toEqual([
        expect.objectContaining({ scheduleId: almoco.id, state: 'postponed', afterWorkoutSessionId: sessao.id }),
      ]);
    });
  });

  it('a sessão continua em andamento depois do ajuste', async () => {
    await preparar();
    await horario('Almoço', 'lunch', '12:30');
    const sessao = await iniciar();
    fireEvent.click(await screen.findByRole('button', { name: /^ajustar refeições/i }));
    const regiao = await screen.findByRole('region', { name: /refeições do horário/i });
    fireEvent.click(within(within(regiao).getByRole('group', { name: /^almoço/i })).getByRole('button', { name: /^\+30 min$/i }));
    await waitFor(async () => expect(await db.mealDayStatus.count()).toBe(1));
    expect((await sessaoAtual())?.id).toBe(sessao.id);
    expect(await screen.findByRole('button', { name: /registrar série/i })).toBeTruthy();
  });

  it('aceite H23 pela tela: depois de "Deixar para depois", o painel mostra "Almoço · depois do treino"', async () => {
    await preparar();
    await horario('Almoço', 'lunch', '12:30');
    await horario('Jantar', 'dinner', '20:00');
    await iniciar();
    fireEvent.click(await screen.findByRole('button', { name: /^ajustar refeições/i }));
    const regiao = await screen.findByRole('region', { name: /refeições do horário/i });
    fireEvent.click(within(within(regiao).getByRole('group', { name: /^almoço/i })).getByRole('button', { name: /^deixar para depois$/i }));
    await waitFor(async () => expect(await db.mealDayStatus.count()).toBe(1));

    cleanup();
    render(<DaySummaryPanel data={data} onOpen={vi.fn()} />);
    const painel = await screen.findByRole('region', { name: /^hoje$/i });
    expect(await within(painel).findByRole('button', { name: /^almoço · depois do treino$/i })).toBeTruthy();
  });
});
