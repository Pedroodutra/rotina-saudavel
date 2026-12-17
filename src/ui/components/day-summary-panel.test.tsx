// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { DaySummaryTarget } from '../../domain/day-summary';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import type { MealType } from '../../domain/nutrition';
import { expandPlan } from '../../domain/recurrence';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { TrainingPlan } from '../../domain/training/types';
import type { IsoUtc, LocalDate, LocalTime } from '../../domain/types';
import { DaySummaryPanel } from './day-summary-panel';

/**
 * T-321 (H23): painel "Hoje" (`DaySummaryPanel`).
 * Contrato de UI assumido:
 * - Uma região "Hoje" com título `h2` (nunca `h1`: a casca já tem o seu, D3-14).
 * - O conteúdo vem de `data.daySummary.summary(hoje, agora)` (hoje no fuso do perfil).
 *   Cada item do resumo é um botão com o rótulo do domínio ("Água 1.250/2.000 ml",
 *   "Refeições 2 de 4", "Remédios 1 de 2", "Treino A pendente", "Almoço · depois do
 *   treino"). Tocar chama `onOpen(target)`.
 * - Pendente e feito ficam separados em duas listas: "Pendente" e "Feito"
 *   (`role="list"` com `aria-label`). Lista vazia pode não aparecer.
 * - Refeição adiada mostra o horário efetivo (`dueAtUtc`), não o do plano.
 * - Dias seguidos: só com `profile.streakEnabled === true` (desligado por padrão). Mostra
 *   "N dias com o dia registrado" (singular "1 dia") e "Melhor sequência: M dias".
 * - Nenhum texto de culpa ou cobrança, em nenhum estado.
 * - Falha ao carregar ⇒ aviso (`alert`) neutro.
 */

const HOJE: LocalDate = '2026-12-17';
const FUSO = deviceTimeZone();

function hora(hhmm: LocalTime, dia: LocalDate = HOJE): IsoUtc {
  return localToUtc(dia, hhmm, FUSO).utc;
}

const AGORA = hora('12:20');

/** Palavras de culpa, cobrança ou perda que o painel nunca usa. */
const CULPA =
  /esqueceu|esquecido|falhou|falha sua|perdeu|quebrou|zerou|deveria|não cumpriu|culpa|vergonha|que pena|atrasad|ainda não fez/i;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-painel-hoje-${crypto.randomUUID()}`);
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

// ---- sementes -----------------------------------------------------------------

async function agua(totalMl: number, goalMl?: number): Promise<void> {
  await data.water.saveConfig(
    { start: '08:00', end: '22:00', intervalMinutes: 120 },
    { suggestedAmountMl: 250, quickAmountsMl: [250, 500], ...(goalMl !== undefined ? { dailyGoalMl: goalMl } : {}) },
    FUSO,
    '2026-12-01',
  );
  if (totalMl > 0) await data.water.addLog({ amountMl: totalMl, occurredAtUtc: hora('10:00'), timeZoneId: FUSO, source: 'manual' });
}

async function horario(label: string, mealType: MealType, hhmm: LocalTime): Promise<MealSchedule> {
  return data.mealSchedule.save(
    { mealType, label, plannedItems: [], remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES], rule: { type: 'daily', times: [hhmm] } },
    '2026-12-01T12:00:00.000Z',
  );
}

async function quatroRefeicoes(): Promise<Record<'cafe' | 'almoco' | 'lanche' | 'jantar', MealSchedule>> {
  return {
    cafe: await horario('Café da manhã', 'breakfast', '07:00'),
    almoco: await horario('Almoço', 'lunch', '12:30'),
    lanche: await horario('Lanche', 'snack', '16:00'),
    jantar: await horario('Jantar', 'dinner', '20:00'),
  };
}

async function remedios(tomados: number): Promise<void> {
  const a = await data.medication.create({ name: 'Remédio A', instructions: '' }, { type: 'daily', times: ['08:00'] }, '2026-12-01');
  const b = await data.medication.create({ name: 'Remédio B', instructions: '' }, { type: 'daily', times: ['21:00'] }, '2026-12-01');
  const ativos = await data.medication.listActive();
  for (const plano of [a, b].slice(0, tomados)) {
    const recorrencia = ativos.find((x) => x.plan.id === plano.id)?.recurrence;
    if (!recorrencia) throw new Error('recorrência do remédio não encontrada');
    const [ocorrencia] = expandPlan(recorrencia, HOJE, HOJE);
    if (!ocorrencia) throw new Error('remédio sem ocorrência no dia');
    await data.medication.record(ocorrencia, 'taken', hora('08:05'));
  }
}

const PLANO_AB: TrainingPlan = {
  id: 'plano-ab',
  name: 'AB',
  revision: 1,
  days: [
    { id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] },
    { id: 'dia-b', label: 'B', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] },
  ],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

async function treinoAB(): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(PLANO_AB);
}

async function iniciarTreino(inicio: IsoUtc): Promise<string> {
  const ocorrencia = await data.training.nextOccurrence(HOJE);
  if (!ocorrencia) throw new Error('sem ocorrência de treino');
  return (await data.training.startSession(ocorrencia, inicio)).id;
}

async function concluirTreino(fim: IsoUtc): Promise<void> {
  const ocorrencia = await data.training.nextOccurrence(HOJE);
  if (!ocorrencia) throw new Error('sem ocorrência de treino');
  await data.training.closeOccurrence(ocorrencia.occurrenceKey, 'completed', fim);
}

/** Água registrada às 10:00 de cada dia. */
async function aguaNosDias(dias: LocalDate[]): Promise<void> {
  for (const dia of dias) {
    await data.water.addLog({ amountMl: 250, occurredAtUtc: hora('10:00', dia), timeZoneId: FUSO, source: 'manual' });
  }
}

// ---- tela -----------------------------------------------------------------------

function montar() {
  const onOpen = vi.fn<(target: DaySummaryTarget) => void>();
  render(<DaySummaryPanel data={data} onOpen={onOpen} />);
  return { onOpen };
}

function painel(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^hoje$/i });
}

async function item(nome: RegExp): Promise<HTMLElement> {
  return within(await painel()).findByRole('button', { name: nome });
}

async function lista(nome: RegExp): Promise<HTMLElement> {
  return within(await painel()).findByRole('list', { name: nome });
}

/** Espera o painel carregar (o item de água sempre existe) e devolve o texto. */
async function textoDoPainel(): Promise<string> {
  await item(/^água/i);
  return (await painel()).textContent ?? '';
}

describe('DaySummaryPanel: a região', () => {
  it('é uma região "Hoje" com título h2', async () => {
    montar();
    expect(within(await painel()).getByRole('heading', { level: 2, name: /^hoje$/i })).toBeTruthy();
  });

  it('não usa h1', async () => {
    montar();
    await item(/^água/i);
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });
});

describe('DaySummaryPanel: os itens do dia (H23)', () => {
  it('água: "Água 1.250/2.000 ml"', async () => {
    await agua(1250, 2000);
    montar();
    expect(await item(/^água 1\.250\/2\.000 ml$/i)).toBeTruthy();
  });

  it('refeições: "Refeições 2 de 4"', async () => {
    const r = await quatroRefeicoes();
    await data.mealSchedule.markEaten(r.cafe.id, HOJE, hora('07:10'));
    await data.mealSchedule.markEaten(r.almoco.id, HOJE, hora('12:10'));
    montar();
    expect(await item(/^refeições 2 de 4$/i)).toBeTruthy();
  });

  it('remédios: "Remédios 1 de 2"', async () => {
    await remedios(1);
    montar();
    expect(await item(/^remédios 1 de 2$/i)).toBeTruthy();
  });

  it('treino: "Treino A pendente"', async () => {
    await treinoAB();
    montar();
    expect(await item(/^treino a pendente$/i)).toBeTruthy();
  });

  it('sem refeições, remédios e treino, só a água aparece', async () => {
    montar();
    await item(/^água/i);
    expect(within(await painel()).getAllByRole('button')).toHaveLength(1);
  });
});

describe('DaySummaryPanel: pendente e feito', () => {
  it('a água abaixo da meta fica na lista "Pendente"', async () => {
    await agua(1250, 2000);
    montar();
    expect(within(await lista(/^pendente$/i)).getByRole('button', { name: /^água/i })).toBeTruthy();
  });

  it('a água na meta fica na lista "Feito"', async () => {
    await agua(2000, 2000);
    montar();
    expect(within(await lista(/^feito$/i)).getByRole('button', { name: /^água 2\.000\/2\.000 ml$/i })).toBeTruthy();
  });

  it('treino concluído hoje fica em "Feito" ("Treino A feito")', async () => {
    await treinoAB();
    await iniciarTreino(hora('07:00'));
    await concluirTreino(hora('08:00'));
    montar();
    expect(within(await lista(/^feito$/i)).getByRole('button', { name: /^treino a feito$/i })).toBeTruthy();
  });

  it('o mesmo item não aparece nas duas listas', async () => {
    await agua(2000, 2000);
    montar();
    await lista(/^feito$/i);
    const pendente = within(await painel()).queryByRole('list', { name: /^pendente$/i });
    expect(pendente ? within(pendente).queryByRole('button', { name: /^água/i }) : null).toBeNull();
  });
});

describe('DaySummaryPanel: tocar num item leva à tela dele', () => {
  it.each<[string, DaySummaryTarget, () => Promise<void>, RegExp]>([
    ['água', 'water', () => agua(1250, 2000), /^água/i],
    ['refeições', 'nutrition', async () => void (await quatroRefeicoes()), /^refeições/i],
    ['remédios', 'medications', () => remedios(1), /^remédios/i],
    ['treino', 'training', () => treinoAB(), /^treino/i],
  ])('%s ⇒ onOpen("%s")', async (_nome, alvo, semear, rotulo) => {
    await semear();
    const { onOpen } = montar();
    fireEvent.click(await item(rotulo));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(alvo);
  });

  it('"Almoço · depois do treino" leva à Alimentação', async () => {
    const r = await quatroRefeicoes();
    await treinoAB();
    const sessao = await iniciarTreino(hora('12:15'));
    await data.mealSchedule.postpone(r.almoco.id, HOJE, { afterWorkoutSessionId: sessao }, hora('12:20'));
    const { onOpen } = montar();
    fireEvent.click(await item(/^almoço · depois do treino$/i));
    expect(onOpen).toHaveBeenCalledWith('nutrition');
  });
});

describe('DaySummaryPanel: refeição adiada', () => {
  it('aceite H23: almoço deixado para depois do treino em andamento ⇒ "Almoço · depois do treino"', async () => {
    const r = await quatroRefeicoes();
    await treinoAB();
    const sessao = await iniciarTreino(hora('12:15'));
    await data.mealSchedule.postpone(r.almoco.id, HOJE, { afterWorkoutSessionId: sessao }, hora('12:20'));
    montar();
    expect(await item(/^almoço · depois do treino$/i)).toBeTruthy();
  });

  it('depois que o treino termina, mostra o horário do fim do treino (13:05), não o do plano', async () => {
    const r = await quatroRefeicoes();
    await treinoAB();
    const sessao = await iniciarTreino(hora('12:15'));
    await data.mealSchedule.postpone(r.almoco.id, HOJE, { afterWorkoutSessionId: sessao }, hora('12:20'));
    await concluirTreino(hora('13:05'));
    vi.setSystemTime(new Date(hora('13:10')));
    montar();
    expect(await item(/^almoço · 13:05$/i)).toBeTruthy();
    expect(within(await painel()).queryByText(/12:30/)).toBeNull();
  });

  it('adiada +30 min ⇒ "Almoço · 13:00"', async () => {
    const r = await quatroRefeicoes();
    await data.mealSchedule.postpone(r.almoco.id, HOJE, { minutes: 30 }, hora('12:20'));
    montar();
    expect(await item(/^almoço · 13:00$/i)).toBeTruthy();
  });

  it('a refeição adiada fica em "Pendente"', async () => {
    const r = await quatroRefeicoes();
    await data.mealSchedule.postpone(r.almoco.id, HOJE, { minutes: 30 }, hora('12:20'));
    montar();
    expect(within(await lista(/^pendente$/i)).getByRole('button', { name: /^almoço · 13:00$/i })).toBeTruthy();
  });
});

describe('DaySummaryPanel: dias seguidos', () => {
  it('desligado por padrão: o contador não aparece', async () => {
    await aguaNosDias(['2026-12-15', '2026-12-16', HOJE]);
    montar();
    const texto = await textoDoPainel();
    expect(texto).not.toMatch(/dias? com o dia registrado/i);
    expect(texto).not.toMatch(/melhor sequência/i);
  });

  it('com streakEnabled false, o contador não aparece', async () => {
    await db.profile.update('singleton', { streakEnabled: false });
    await aguaNosDias(['2026-12-16', HOJE]);
    montar();
    expect(await textoDoPainel()).not.toMatch(/dias? com o dia registrado/i);
  });

  it('ligado: 3 dias seguidos ⇒ "3 dias com o dia registrado"', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    await aguaNosDias(['2026-12-15', '2026-12-16', HOJE]);
    montar();
    expect(await within(await painel()).findByText(/3 dias com o dia registrado/i)).toBeTruthy();
  });

  it('ligado: 1 dia ⇒ singular, "1 dia com o dia registrado"', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    await aguaNosDias([HOJE]);
    montar();
    expect(await within(await painel()).findByText(/\b1 dia com o dia registrado/i)).toBeTruthy();
  });

  it('ligado: mostra a melhor sequência ("Melhor sequência: 4 dias") ao lado da atual', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    await aguaNosDias(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-16', HOJE]);
    montar();
    const p = await painel();
    expect(await within(p).findByText(/2 dias com o dia registrado/i)).toBeTruthy();
    expect(within(p).getByText(/melhor sequência: 4 dias/i)).toBeTruthy();
  });

  it('hoje ainda sem registro não encerra a sequência de ontem', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    await aguaNosDias(['2026-12-15', '2026-12-16']);
    montar();
    expect(await within(await painel()).findByText(/2 dias com o dia registrado/i)).toBeTruthy();
  });
});

describe('DaySummaryPanel: nenhum texto de culpa', () => {
  it('com tudo pendente (água, 4 refeições, 2 remédios, treino)', async () => {
    await agua(0, 2000);
    await quatroRefeicoes();
    await remedios(0);
    await treinoAB();
    montar();
    await item(/^treino a pendente$/i);
    expect(await textoDoPainel()).not.toMatch(CULPA);
  });

  it('com o contador ligado depois de dias sem registro', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    await aguaNosDias(['2026-12-05', '2026-12-06', '2026-12-07']);
    montar();
    const p = await painel();
    await within(p).findByText(/melhor sequência: 3 dias/i);
    expect(p.textContent ?? '').not.toMatch(CULPA);
  });
});

describe('DaySummaryPanel: falha ao carregar', () => {
  it('mostra um aviso, sem culpa', async () => {
    vi.spyOn(data.daySummary, 'summary').mockRejectedValue(new Error('banco indisponível'));
    montar();
    const aviso = await screen.findByRole('alert');
    await waitFor(() => expect(aviso.textContent ?? '').not.toBe(''));
    expect(aviso.textContent ?? '').not.toMatch(CULPA);
  });
});
