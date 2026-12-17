// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { NutritionScreen } from './nutrition';

/**
 * T-320 (H22): horários das refeições na Alimentação.
 * Contrato de UI assumido:
 * - Seção (região) "Horários das refeições", com `h2`, na tela de Alimentação.
 * - Cada horário ativo aparece como um item da lista "Horários cadastrados" com o nome,
 *   a hora ("Almoço · 12:30") e o estado de hoje ("Pendente", "Comida", "Adiada"…).
 * - "Novo horário" abre o formulário "Horário de refeição" (MealScheduleForm);
 *   salvar fecha o formulário e o horário entra na lista.
 * - Cada item tem "Editar <nome>" (abre o formulário preenchido) e "Arquivar <nome>"
 *   (sai da lista; o registro fica com `archivedAt`).
 * - O formulário só aparece depois de "Novo horário"/"Editar": os testes antigos da
 *   Alimentação procuram rótulos únicos na tela (D3-14).
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '10:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-alimentacao-horarios-${crypto.randomUUID()}`);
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

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escolher(select: HTMLElement, texto: string): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => o.textContent?.trim() === texto);
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(select, opcao.value);
}

function secao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /horários das refeições/i });
}

async function almocoGravado(): Promise<string> {
  const s = await data.mealSchedule.save(
    { mealType: 'lunch', label: 'Almoço', plannedItems: [], remindersMinutesBefore: [15, 5, 0], rule: { type: 'daily', times: ['12:30'] } },
    AGORA,
  );
  return s.id;
}

async function itemDaLista(nome: RegExp): Promise<HTMLElement> {
  const lista = await within(await secao()).findByRole('list', { name: /horários cadastrados/i });
  const item = (await within(lista).findAllByRole('listitem')).find((li) => nome.test(li.textContent ?? ''));
  if (!item) throw new Error(`horário ${String(nome)} não está na lista`);
  return item;
}

describe('Alimentação: seção "Horários das refeições"', () => {
  it('a seção existe, com título h2', async () => {
    render(<NutritionScreen data={data} />);
    const s = await secao();
    expect(within(s).getByRole('heading', { level: 2, name: /horários das refeições/i })).toBeTruthy();
  });

  it('o formulário não aparece antes de "Novo horário"', async () => {
    render(<NutritionScreen data={data} />);
    await secao();
    expect(screen.queryByRole('form', { name: /horário de refeição/i })).toBeNull();
  });

  it('a tela continua com um único h1', async () => {
    render(<NutritionScreen data={data} />);
    fireEvent.click(await within(await secao()).findByRole('button', { name: /novo horário/i }));
    await screen.findByRole('form', { name: /horário de refeição/i });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});

describe('Alimentação: aceite H22 pela tela', () => {
  it('"Novo horário" + almoço às 12:30 ⇒ gravado com os lembretes 15, 5 e 0', async () => {
    render(<NutritionScreen data={data} />);
    fireEvent.click(await within(await secao()).findByRole('button', { name: /novo horário/i }));
    const f = await screen.findByRole('form', { name: /horário de refeição/i });
    escolher(await within(f).findByLabelText(/^tipo da refeição/i), 'Almoço');
    preencher(within(f).getByLabelText(/^nome/i), 'Almoço');
    preencher(within(f).getByLabelText(/^horário/i), '12:30');
    fireEvent.click(within(f).getByRole('button', { name: /salvar horário/i }));
    await waitFor(async () => {
      const lista = await data.mealSchedule.list();
      expect(lista.map(({ schedule, plan }) => [schedule.label, plan.rule, schedule.remindersMinutesBefore])).toEqual([
        ['Almoço', { type: 'daily', times: ['12:30'] }, [15, 5, 0]],
      ]);
    });
  });

  it('depois de salvar, o formulário fecha e o almoço aparece na lista com 12:30', async () => {
    render(<NutritionScreen data={data} />);
    fireEvent.click(await within(await secao()).findByRole('button', { name: /novo horário/i }));
    const f = await screen.findByRole('form', { name: /horário de refeição/i });
    escolher(await within(f).findByLabelText(/^tipo da refeição/i), 'Almoço');
    preencher(within(f).getByLabelText(/^nome/i), 'Almoço');
    preencher(within(f).getByLabelText(/^horário/i), '12:30');
    fireEvent.click(within(f).getByRole('button', { name: /salvar horário/i }));
    await waitFor(() => expect(screen.queryByRole('form', { name: /horário de refeição/i })).toBeNull());
    expect((await itemDaLista(/almoço/i)).textContent).toMatch(/12:30/);
  });
});

describe('Alimentação: lista do dia com o estado', () => {
  it('um horário de hoje ainda não comido aparece como "Pendente"', async () => {
    await almocoGravado();
    render(<NutritionScreen data={data} />);
    expect((await itemDaLista(/almoço/i)).textContent).toMatch(/pendente/i);
  });

  it('depois de "Já comi", aparece como "Comida"', async () => {
    const id = await almocoGravado();
    await data.mealSchedule.markEaten(id, HOJE, AGORA);
    render(<NutritionScreen data={data} />);
    const item = await itemDaLista(/almoço/i);
    expect(item.textContent).toMatch(/comida/i);
    expect(item.textContent).not.toMatch(/pendente/i);
  });
});

describe('Alimentação: editar e arquivar', () => {
  it('"Editar Almoço" abre o formulário preenchido', async () => {
    await almocoGravado();
    render(<NutritionScreen data={data} />);
    fireEvent.click(within(await itemDaLista(/almoço/i)).getByRole('button', { name: /editar almoço/i }));
    const f = await screen.findByRole('form', { name: /horário de refeição/i });
    await waitFor(() => expect((within(f).getByLabelText(/^horário/i) as HTMLInputElement).value).toBe('12:30'));
  });

  it('"Arquivar Almoço" tira da lista e grava archivedAt', async () => {
    const id = await almocoGravado();
    render(<NutritionScreen data={data} />);
    fireEvent.click(within(await itemDaLista(/almoço/i)).getByRole('button', { name: /arquivar almoço/i }));
    await waitFor(async () => expect((await db.mealSchedules.get(id))?.archivedAt).toBeDefined());
    await waitFor(() => expect(within(screen.getByRole('region', { name: /horários das refeições/i })).queryByText(/12:30/)).toBeNull());
  });
});
