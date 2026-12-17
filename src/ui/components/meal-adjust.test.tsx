// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import type { MealTemplateItem, MealType } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { TrainingPlan } from '../../domain/training/types';
import type { IsoUtc, LocalDate, LocalTime } from '../../domain/types';
import { MealAdjust } from './meal-adjust';

/**
 * T-321 (H23): refeições do horário durante o treino (`MealAdjust`).
 * Contrato de UI assumido:
 * - Com refeições pendentes "do horário", o componente mostra o botão "Ajustar refeições"
 *   (`aria-expanded`). Sem nenhuma, não mostra nada.
 *   "Do horário" = pendente (ou adiada) com o horário efetivo a até 60 min de agora;
 *   uma refeição horas depois (jantar às 20:00 com o treino às 12:20) não aparece.
 * - Tocar abre a região "Refeições do horário"; o foco vai para o título dela
 *   (tabindex -1). "Fechar" esconde a região e devolve o foco a "Ajustar refeições".
 * - Cada refeição é um grupo com o nome dela, com os botões:
 *   "Deixar para depois" (= fim deste treino: `postpone(…, { afterWorkoutSessionId })`),
 *   "+30 min", "+60 min" e "Juntar com a próxima" (só quando há uma próxima pendente hoje).
 * - Depois de um ajuste, uma mensagem de status (`role="status"`) descreve o resultado:
 *   "depois do treino", o horário novo ("13:00") ou a refeição que recebeu os itens
 *   ("Jantar (com lanche)").
 * - Falha ao gravar ⇒ aviso (`alert`).
 */

const HOJE: LocalDate = '2026-12-17';
const FUSO = deviceTimeZone();

function hora(hhmm: LocalTime): IsoUtc {
  return localToUtc(HOJE, hhmm, FUSO).utc;
}

let db: RotinaDB;
let data: DataLayer;

function relogio(hhmm: LocalTime): void {
  vi.setSystemTime(new Date(hora(hhmm)));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  relogio('12:20');
  db = new RotinaDB(`teste-ajuste-refeicao-${crypto.randomUUID()}`);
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

function itemPlanejado(nome: string, gramas: number): MealTemplateItem {
  return {
    foodId: `f-${nome}`,
    foodNameSnapshot: nome,
    baseQuantityMilliSnapshot: 100_000,
    baseUnitSnapshot: 'g',
    perBaseSnapshot: { energyMilliKcal: 100_000, proteinMg: 1_000, carbsMg: 1_000, fatMg: 1_000 },
    defaultQuantityMilli: gramas * 1_000,
  };
}

async function horario(label: string, mealType: MealType, hhmm: LocalTime, itens: MealTemplateItem[] = []): Promise<MealSchedule> {
  return data.mealSchedule.save(
    { mealType, label, plannedItems: itens, remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES], rule: { type: 'daily', times: [hhmm] } },
    '2026-12-01T12:00:00.000Z',
  );
}

const PLANO_A: TrainingPlan = {
  id: 'plano-a',
  name: 'A',
  revision: 1,
  days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] }],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

/** Treino A em andamento desde `inicio`. */
async function treinoEmAndamento(inicio: IsoUtc): Promise<string> {
  await data.training.ensureCatalog();
  await data.training.savePlan(PLANO_A);
  const ocorrencia = await data.training.nextOccurrence(HOJE);
  if (!ocorrencia) throw new Error('sem ocorrência de treino');
  return (await data.training.startSession(ocorrencia, inicio)).id;
}

function montar(sessionId: string): HTMLElement {
  return render(<MealAdjust data={data} sessionId={sessionId} />).container as HTMLElement;
}

function alternar(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^ajustar refeições/i });
}

async function abrir(): Promise<HTMLElement> {
  fireEvent.click(await alternar());
  return screen.findByRole('region', { name: /refeições do horário/i });
}

async function grupo(nome: RegExp): Promise<HTMLElement> {
  return within(await abrir()).findByRole('group', { name: nome });
}

async function statusCom(texto: RegExp): Promise<void> {
  await waitFor(() => {
    const mensagens = screen.queryAllByRole('status').map((s) => s.textContent ?? '');
    expect(mensagens.some((m) => texto.test(m)), `status: ${JSON.stringify(mensagens)}`).toBe(true);
  });
}

async function refeicao(scheduleId: string) {
  return (await data.mealSchedule.day(HOJE)).find((m) => m.schedule.id === scheduleId);
}

/** Espera o componente carregar: sem refeição do horário, ele não renderiza nada (nem texto). */
async function semAjuste(container: HTMLElement): Promise<void> {
  await new Promise((r) => setTimeout(r, 150));
  expect(screen.queryByRole('button', { name: /ajustar refeições/i })).toBeNull();
  expect((container.textContent ?? '').trim()).toBe('');
}

describe('MealAdjust: quando aparece', () => {
  it('sem horários de refeição, não mostra nada', async () => {
    const sessao = await treinoEmAndamento(hora('12:15'));
    await semAjuste(montar(sessao));
  });

  it('com o almoço às 12:30 e o treino às 12:20, mostra "Ajustar refeições"', async () => {
    await horario('Almoço', 'lunch', '12:30');
    const sessao = await treinoEmAndamento(hora('12:15'));
    montar(sessao);
    expect(await alternar()).toBeTruthy();
  });

  it('só com o jantar às 20:00, às 12:20 não há refeição do horário', async () => {
    await horario('Jantar', 'dinner', '20:00');
    const sessao = await treinoEmAndamento(hora('12:15'));
    await semAjuste(montar(sessao));
  });

  it('almoço já registrado ("Já comi") não aparece; o lanche das 13:00 sim', async () => {
    const almoco = await horario('Almoço', 'lunch', '12:30');
    await horario('Lanche', 'snack', '13:00');
    await data.mealSchedule.markEaten(almoco.id, HOJE, hora('12:05'));
    const sessao = await treinoEmAndamento(hora('12:15'));
    montar(sessao);
    const regiao = await abrir();
    expect(within(regiao).getByRole('group', { name: /^lanche/i })).toBeTruthy();
    expect(within(regiao).queryByRole('group', { name: /^almoço/i })).toBeNull();
  });

  it('a lista mostra o almoço e não o jantar das 20:00', async () => {
    await horario('Almoço', 'lunch', '12:30');
    await horario('Jantar', 'dinner', '20:00');
    const sessao = await treinoEmAndamento(hora('12:15'));
    montar(sessao);
    const regiao = await abrir();
    expect(within(regiao).getByRole('group', { name: /^almoço/i })).toBeTruthy();
    expect(within(regiao).queryByRole('group', { name: /^jantar/i })).toBeNull();
  });
});

describe('MealAdjust: foco ao abrir e fechar', () => {
  it('"Ajustar refeições" começa fechado (aria-expanded="false")', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    expect((await alternar()).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: /refeições do horário/i })).toBeNull();
  });

  it('ao abrir, aria-expanded="true" e o foco vai para o título da região', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    const regiao = await abrir();
    expect((await alternar()).getAttribute('aria-expanded')).toBe('true');
    const titulo = within(regiao).getByRole('heading', { name: /refeições do horário/i });
    expect(titulo.getAttribute('tabindex')).toBe('-1');
    await waitFor(() => expect(document.activeElement).toBe(titulo));
  });

  it('"Fechar" esconde a região e devolve o foco a "Ajustar refeições"', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    const regiao = await abrir();
    fireEvent.click(within(regiao).getByRole('button', { name: /^fechar$/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /refeições do horário/i })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^ajustar refeições/i })));
  });

  it('não usa h1 (a tela de Treino já tem o seu)', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    await abrir();
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });
});

describe('MealAdjust: "Deixar para depois"', () => {
  it('aceite H23: às 12:20 com o treino A em andamento, o almoço passa para o fim deste treino', async () => {
    const almoco = await horario('Almoço', 'lunch', '12:30');
    const sessao = await treinoEmAndamento(hora('12:15'));
    montar(sessao);
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^deixar para depois$/i }));
    await waitFor(async () => {
      expect(await db.mealDayStatus.toArray()).toEqual([
        expect.objectContaining({ scheduleId: almoco.id, localDate: HOJE, state: 'postponed', afterWorkoutSessionId: sessao }),
      ]);
    });
    const efetiva = await refeicao(almoco.id);
    expect(efetiva).toMatchObject({ state: 'postponed', afterWorkout: true, dueAtUtc: undefined });
  });

  it('depois de "Deixar para depois", o status diz "depois do treino"', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^deixar para depois$/i }));
    await statusCom(/depois do treino/i);
  });

  it('"+30 min" adia o almoço das 12:30 para 13:00', async () => {
    const almoco = await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^\+30 min$/i }));
    await waitFor(async () => expect((await refeicao(almoco.id))?.dueAtUtc).toBe(hora('13:00')));
    await statusCom(/13:00/);
  });

  it('"+60 min" adia o almoço das 12:30 para 13:30', async () => {
    const almoco = await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^\+60 min$/i }));
    await waitFor(async () => expect((await refeicao(almoco.id))?.dueAtUtc).toBe(hora('13:30')));
  });

  it('não grava "Já comi" (nenhuma refeição registrada)', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^deixar para depois$/i }));
    await waitFor(async () => expect(await db.mealDayStatus.count()).toBe(1));
    expect(await db.mealRecords.count()).toBe(0);
  });

  it('falha ao gravar ⇒ aviso, e nada muda', async () => {
    await horario('Almoço', 'lunch', '12:30');
    montar(await treinoEmAndamento(hora('12:15')));
    vi.spyOn(data.mealSchedule, 'postpone').mockRejectedValue(new Error('disco cheio'));
    fireEvent.click(within(await grupo(/^almoço/i)).getByRole('button', { name: /^deixar para depois$/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await db.mealDayStatus.count()).toBe(0);
  });
});

describe('MealAdjust: "Juntar com a próxima"', () => {
  async function lancheEJantar(): Promise<{ lanche: MealSchedule; jantar: MealSchedule; sessao: string }> {
    relogio('15:50');
    const lanche = await horario('Lanche', 'snack', '16:00', [itemPlanejado('Banana', 100)]);
    const jantar = await horario('Jantar', 'dinner', '20:00', [itemPlanejado('Arroz', 150), itemPlanejado('Feijão', 100)]);
    const sessao = await treinoEmAndamento(hora('15:45'));
    return { lanche, jantar, sessao };
  }

  it('aceite H23: juntar o lanche ⇒ resta "Jantar (com lanche)" com os itens das duas', async () => {
    const { lanche, jantar, sessao } = await lancheEJantar();
    montar(sessao);
    fireEvent.click(within(await grupo(/^lanche/i)).getByRole('button', { name: /^juntar com a próxima$/i }));
    await waitFor(async () => expect((await refeicao(lanche.id))?.state).toBe('merged'));
    const restantes = (await data.mealSchedule.day(HOJE)).filter((m) => m.state !== 'merged');
    expect(restantes.map((m) => m.displayLabel)).toEqual(['Jantar (com lanche)']);
    expect((await refeicao(jantar.id))?.items.map((i) => i.foodNameSnapshot).sort()).toEqual(['Arroz', 'Banana', 'Feijão']);
  });

  it('depois de juntar, o status mostra "Jantar (com lanche)"', async () => {
    const { sessao } = await lancheEJantar();
    montar(sessao);
    fireEvent.click(within(await grupo(/^lanche/i)).getByRole('button', { name: /^juntar com a próxima$/i }));
    await statusCom(/jantar \(com lanche\)/i);
  });

  it('sem uma próxima refeição pendente hoje, "Juntar com a próxima" não aparece', async () => {
    relogio('19:50');
    await horario('Jantar', 'dinner', '20:00');
    montar(await treinoEmAndamento(hora('19:45')));
    const g = await grupo(/^jantar/i);
    expect(within(g).queryByRole('button', { name: /juntar com a próxima/i })).toBeNull();
    expect(within(g).getByRole('button', { name: /^deixar para depois$/i })).toBeTruthy();
  });

  it('falha ao juntar ⇒ aviso, e o lanche continua pendente', async () => {
    const { lanche, sessao } = await lancheEJantar();
    montar(sessao);
    vi.spyOn(data.mealSchedule, 'mergeIntoNext').mockRejectedValue(new Error('disco cheio'));
    fireEvent.click(within(await grupo(/^lanche/i)).getByRole('button', { name: /^juntar com a próxima$/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((await refeicao(lanche.id))?.state).toBe('pending');
  });
});
