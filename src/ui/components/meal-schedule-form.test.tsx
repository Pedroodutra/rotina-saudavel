// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { buildIcs } from '../../domain/ics';
import { itemTotals, type MealTemplateItem } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { MealScheduleForm } from './meal-schedule-form';

/**
 * T-320 (H22): cadastro de refeição com horário.
 * Contrato de UI assumido:
 * - Um formulário (`form`) com o nome "Horário de refeição".
 * - Campos: "Tipo da refeição" (select com os rótulos da Alimentação: "Almoço"…),
 *   "Nome", "Horário" (HH:MM) e o grupo "Dias da semana" (caixas seg … dom, todas
 *   marcadas por padrão). Todos os dias ⇒ regra `daily`; só alguns ⇒ `weekly_days`
 *   (0 = domingo); nenhum dia ⇒ aviso.
 * - Itens planejados: de um modelo (select "Usar um modelo", escolher já preenche) ou
 *   do catálogo (a mesma busca "Buscar alimento" + porção + "Adicionar à refeição" da
 *   Alimentação). Ficam na lista "Itens planejados", cada um com o campo
 *   "Quantidade de <alimento>" (na unidade do alimento). Quantidade que não é > 0 ⇒
 *   aviso e nada gravado (sugestão da Sentinela).
 * - Grupo "Lembretes do Calendário": até 3 campos "Lembrete N (minutos antes)", padrão
 *   15, 5 e 0, cada um com "Remover lembrete N"; "Adicionar lembrete" só com menos de 3.
 *   Minutos inteiros ≥ 0; outro valor ⇒ aviso.
 * - "Salvar horário" grava pelo `mealSchedule.save` e chama `onSaved`; "Cancelar" chama
 *   `onCancel` sem gravar. Toque duplo grava uma vez.
 * - Com `scheduleId`, o formulário vem preenchido e salvar edita o mesmo horário.
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '10:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-horario-refeicao-${crypto.randomUUID()}`);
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

const FEIJAO: MealTemplateItem = {
  foodId: 'f-feijao',
  foodNameSnapshot: 'Feijão de casa',
  baseQuantityMilliSnapshot: 100_000,
  baseUnitSnapshot: 'g',
  perBaseSnapshot: { energyMilliKcal: 76_000, proteinMg: 4_800, carbsMg: 13_600, fatMg: 500 },
  defaultQuantityMilli: 150_000,
};

async function modeloAlmoco(): Promise<void> {
  await db.mealTemplates.add({
    id: 'modelo-almoco',
    name: 'Almoço de sempre',
    mealType: 'lunch',
    items: [FEIJAO],
    createdAtUtc: AGORA,
    updatedAtUtc: AGORA,
  });
}

function montar(scheduleId?: string) {
  const onSaved = vi.fn<() => void>();
  const onCancel = vi.fn<() => void>();
  render(<MealScheduleForm data={data} onSaved={onSaved} onCancel={onCancel} {...(scheduleId ? { scheduleId } : {})} />);
  return { onSaved, onCancel };
}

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

/** Os modelos carregam do banco: espera a opção aparecer antes de escolher. */
async function usarModelo(f: HTMLElement): Promise<void> {
  const select = await within(f).findByLabelText(/usar um modelo/i);
  await waitFor(() => escolher(select, 'Almoço de sempre'));
}

function formulario(): Promise<HTMLElement> {
  return screen.findByRole('form', { name: /horário de refeição/i });
}

/** Tipo "Almoço", nome "Almoço" e horário 12:30 (o resto fica no padrão). */
async function almocoAs1230(): Promise<HTMLElement> {
  const f = await formulario();
  escolher(await within(f).findByLabelText(/^tipo da refeição/i), 'Almoço');
  preencher(within(f).getByLabelText(/^nome/i), 'Almoço');
  preencher(within(f).getByLabelText(/^horário/i), '12:30');
  return f;
}

function salvar(f: HTMLElement): void {
  fireEvent.click(within(f).getByRole('button', { name: /salvar horário/i }));
}

async function salvos() {
  return data.mealSchedule.list();
}

async function unicoSalvo() {
  await waitFor(async () => expect(await salvos()).toHaveLength(1));
  const [salvo] = await salvos();
  if (!salvo) throw new Error('nada salvo');
  return salvo;
}

/** Espera um pouco e confere que nada foi gravado. */
async function nadaGravado(): Promise<void> {
  await new Promise((r) => setTimeout(r, 100));
  expect(await db.mealSchedules.count()).toBe(0);
}

function lembretes(f: HTMLElement): HTMLInputElement[] {
  const g = within(f).getByRole('group', { name: /lembretes do calendário/i });
  return within(g).getAllByLabelText(/^lembrete \d/i) as HTMLInputElement[];
}

// ---- .ics (mesmas funções do ics.cut3.test.ts) ----

function linhasIcs(ics: string): string[] {
  return ics
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter((l) => l.length > 0);
}

function blocos(linhas: readonly string[], nome: string): string[][] {
  const out: string[][] = [];
  let atual: string[] | null = null;
  for (const l of linhas) {
    if (l === `BEGIN:${nome}`) atual = [];
    else if (l === `END:${nome}`) {
      if (atual) out.push(atual);
      atual = null;
    } else if (atual) atual.push(l);
  }
  return out;
}

function valor(bloco: readonly string[], nome: string): string | undefined {
  const l = bloco.find((x) => x.startsWith(`${nome}:`) || x.startsWith(`${nome};`));
  return l === undefined ? undefined : l.slice(l.indexOf(':') + 1);
}

function horarioDoAlarme(ev: readonly string[], alarme: readonly string[]): string {
  const inicio = valor(ev, 'DTSTART') ?? '';
  const total = Number(inicio.slice(9, 11)) * 60 + Number(inicio.slice(11, 13));
  const m = /^(-?)PT(\d+)M$/.exec(valor(alarme, 'TRIGGER') ?? '');
  if (!m) throw new Error('TRIGGER inesperado');
  const t = total + (m[1] === '-' ? -1 : 1) * Number(m[2]);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

describe('MealScheduleForm: aceite H22 (almoço às 12:30 com 3 lembretes)', () => {
  it('grava o almoço às 12:30, todos os dias', async () => {
    montar();
    salvar(await almocoAs1230());
    const { schedule, plan } = await unicoSalvo();
    expect(schedule).toMatchObject({ mealType: 'lunch', label: 'Almoço' });
    expect(plan).toMatchObject({ moduleType: 'meal', rule: { type: 'daily', times: ['12:30'] } });
  });

  it('os lembretes vêm no padrão 15, 5 e 0', async () => {
    montar();
    const f = await formulario();
    expect(lembretes(f).map((c) => c.value)).toEqual(['15', '5', '0']);
  });

  it('sem mexer nos lembretes, grava [15, 5, 0]', async () => {
    montar();
    salvar(await almocoAs1230());
    expect((await unicoSalvo()).schedule.remindersMinutesBefore).toEqual([15, 5, 0]);
  });

  it('aceite H22: o .ics do horário gravado tem lembretes às 12:15, 12:25 e 12:30', async () => {
    montar();
    salvar(await almocoAs1230());
    const { schedule, plan } = await unicoSalvo();
    const ics = buildIcs([{ plan, title: schedule.label, alarmsMinutesBefore: schedule.remindersMinutesBefore }], {
      showDetails: false,
      alarmMinutesBefore: 10,
      generatedAtUtc: AGORA,
    });
    const [ev] = blocos(linhasIcs(ics), 'VEVENT');
    const horarios = blocos(ev ?? [], 'VALARM').map((a) => horarioDoAlarme(ev ?? [], a));
    expect(horarios.sort()).toEqual(['12:15', '12:25', '12:30']);
  });

  it('chama onSaved depois de gravar', async () => {
    const { onSaved } = montar();
    salvar(await almocoAs1230());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(await salvos()).toHaveLength(1);
  });

  it('toque duplo em "Salvar horário" grava um horário só', async () => {
    montar();
    const f = await almocoAs1230();
    salvar(f);
    salvar(f);
    await unicoSalvo();
    await new Promise((r) => setTimeout(r, 100));
    expect(await db.mealSchedules.count()).toBe(1);
  });
});

describe('MealScheduleForm: dias da semana', () => {
  it('todos os dias vêm marcados', async () => {
    montar();
    const g = within(await formulario()).getByRole('group', { name: /dias da semana/i });
    const caixas = within(g).getAllByRole('checkbox') as HTMLInputElement[];
    expect(caixas).toHaveLength(7);
    expect(caixas.every((c) => c.checked)).toBe(true);
  });

  it('só de segunda a sexta ⇒ regra weekly_days [1…5]', async () => {
    montar();
    const f = await almocoAs1230();
    const g = within(f).getByRole('group', { name: /dias da semana/i });
    fireEvent.click(within(g).getByRole('checkbox', { name: /^sáb/i }));
    fireEvent.click(within(g).getByRole('checkbox', { name: /^dom/i }));
    salvar(f);
    const { plan } = await unicoSalvo();
    expect(plan.rule).toEqual({ type: 'weekly_days', days: [1, 2, 3, 4, 5], times: ['12:30'] });
  });

  it('nenhum dia ⇒ aviso e nada gravado', async () => {
    montar();
    const f = await almocoAs1230();
    const g = within(f).getByRole('group', { name: /dias da semana/i });
    for (const c of within(g).getAllByRole('checkbox')) fireEvent.click(c);
    salvar(f);
    expect(await within(f).findByRole('alert')).toBeTruthy();
    await nadaGravado();
  });
});

describe('MealScheduleForm: campos obrigatórios', () => {
  it('sem horário ⇒ aviso e nada gravado', async () => {
    montar();
    const f = await almocoAs1230();
    preencher(within(f).getByLabelText(/^horário/i), '');
    salvar(f);
    expect(await within(f).findByRole('alert')).toBeTruthy();
    await nadaGravado();
  });

  it('sem nome ⇒ aviso e nada gravado', async () => {
    montar();
    const f = await almocoAs1230();
    preencher(within(f).getByLabelText(/^nome/i), '   ');
    salvar(f);
    expect(await within(f).findByRole('alert')).toBeTruthy();
    await nadaGravado();
  });

  it('"Cancelar" chama onCancel e não grava', async () => {
    const { onCancel } = montar();
    const f = await almocoAs1230();
    fireEvent.click(within(f).getByRole('button', { name: /^cancelar$/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await nadaGravado();
  });
});

describe('MealScheduleForm: lembretes ajustáveis (no máximo 3)', () => {
  it('ajustar o 1º para 10 ⇒ grava [10, 5, 0]', async () => {
    montar();
    const f = await almocoAs1230();
    preencher(lembretes(f)[0] as HTMLElement, '10');
    salvar(f);
    expect((await unicoSalvo()).schedule.remindersMinutesBefore).toEqual([10, 5, 0]);
  });

  it('remover o 3º ⇒ grava [15, 5]', async () => {
    montar();
    const f = await almocoAs1230();
    fireEvent.click(within(f).getByRole('button', { name: /remover lembrete 3/i }));
    await waitFor(() => expect(lembretes(f)).toHaveLength(2));
    salvar(f);
    expect((await unicoSalvo()).schedule.remindersMinutesBefore).toEqual([15, 5]);
  });

  it('com 3 lembretes não dá para adicionar um 4º', async () => {
    montar();
    const f = await formulario();
    const adicionar = within(f).queryByRole('button', { name: /adicionar lembrete/i }) as HTMLButtonElement | null;
    expect(adicionar === null || adicionar.disabled).toBe(true);
  });

  it('depois de remover um, "Adicionar lembrete" volta e acrescenta um campo', async () => {
    montar();
    const f = await formulario();
    fireEvent.click(within(f).getByRole('button', { name: /remover lembrete 3/i }));
    const adicionar = await within(f).findByRole('button', { name: /adicionar lembrete/i });
    expect((adicionar as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(adicionar);
    await waitFor(() => expect(lembretes(f)).toHaveLength(3));
  });

  it.each(['-5', '2,5', '', 'abc'])('lembrete "%s" ⇒ aviso e nada gravado', async (valorLembrete) => {
    montar();
    const f = await almocoAs1230();
    preencher(lembretes(f)[1] as HTMLElement, valorLembrete);
    salvar(f);
    expect(await within(f).findByRole('alert')).toBeTruthy();
    await nadaGravado();
  });

  it('sem nenhum lembrete também grava (lista vazia: evento sem alarme)', async () => {
    montar();
    const f = await almocoAs1230();
    for (const n of [3, 2, 1]) {
      fireEvent.click(within(f).getByRole('button', { name: new RegExp(`remover lembrete ${n}`, 'i') }));
      await waitFor(() => expect(within(f).queryAllByLabelText(/^lembrete \d/i)).toHaveLength(n - 1));
    }
    salvar(f);
    expect((await unicoSalvo()).schedule.remindersMinutesBefore).toEqual([]);
  });
});

describe('MealScheduleForm: itens planejados', () => {
  it('escolher um modelo preenche a lista "Itens planejados"', async () => {
    await modeloAlmoco();
    montar();
    const f = await almocoAs1230();
    await usarModelo(f);
    const lista = await within(f).findByRole('list', { name: /itens planejados/i });
    expect(lista.textContent).toContain('Feijão de casa');
  });

  it('os itens do modelo são gravados no horário', async () => {
    await modeloAlmoco();
    montar();
    const f = await almocoAs1230();
    await usarModelo(f);
    await within(f).findByRole('list', { name: /itens planejados/i });
    salvar(f);
    expect((await unicoSalvo()).schedule.plannedItems).toEqual([expect.objectContaining({ foodNameSnapshot: 'Feijão de casa', defaultQuantityMilli: 150_000 })]);
  });

  it('do catálogo: arroz 100 g entra como item planejado de 128 kcal', async () => {
    montar();
    const f = await almocoAs1230();
    preencher(await within(f).findByLabelText(/buscar alimento/i), 'arroz');
    fireEvent.click(await within(f).findByRole('button', { name: /^Arroz, tipo 1, cozido/i }));
    preencher(await within(f).findByLabelText(/^quantidade em gramas/i), '100');
    fireEvent.click(within(f).getByRole('button', { name: /adicionar à refeição/i }));
    await within(f).findByRole('list', { name: /itens planejados/i });
    salvar(f);
    const [arroz] = (await unicoSalvo()).schedule.plannedItems;
    expect(arroz?.foodNameSnapshot).toBe('Arroz, tipo 1, cozido');
    expect(arroz && itemTotals(arroz, arroz.defaultQuantityMilli).energyMilliKcal).toBe(128_000);
  });

  it('mudar a quantidade do item na lista grava a nova quantidade', async () => {
    await modeloAlmoco();
    montar();
    const f = await almocoAs1230();
    await usarModelo(f);
    preencher(await within(f).findByLabelText(/^quantidade de feijão de casa/i), '200');
    salvar(f);
    expect((await unicoSalvo()).schedule.plannedItems[0]?.defaultQuantityMilli).toBe(200_000);
  });

  it.each(['0', '-50', '', 'abc'])('quantidade "%s" num item ⇒ aviso e nada gravado', async (q) => {
    await modeloAlmoco();
    montar();
    const f = await almocoAs1230();
    await usarModelo(f);
    preencher(await within(f).findByLabelText(/^quantidade de feijão de casa/i), q);
    salvar(f);
    expect(await within(f).findByRole('alert')).toBeTruthy();
    await nadaGravado();
  });
});

describe('MealScheduleForm: editar', () => {
  async function almocoGravado(): Promise<string> {
    const s = await data.mealSchedule.save(
      { mealType: 'lunch', label: 'Almoço', plannedItems: [FEIJAO], remindersMinutesBefore: [10, 0], rule: { type: 'daily', times: ['12:30'] } },
      AGORA,
    );
    return s.id;
  }

  it('vem preenchido com o horário e os lembretes gravados', async () => {
    const id = await almocoGravado();
    montar(id);
    const f = await formulario();
    await waitFor(() => expect((within(f).getByLabelText(/^horário/i) as HTMLInputElement).value).toBe('12:30'));
    expect(lembretes(f).map((c) => c.value)).toEqual(['10', '0']);
    expect((within(f).getByLabelText(/^nome/i) as HTMLInputElement).value).toBe('Almoço');
  });

  it('salvar edita o mesmo horário (não cria outro)', async () => {
    const id = await almocoGravado();
    montar(id);
    const f = await formulario();
    await waitFor(() => expect((within(f).getByLabelText(/^horário/i) as HTMLInputElement).value).toBe('12:30'));
    preencher(within(f).getByLabelText(/^horário/i), '13:00');
    salvar(f);
    await waitFor(async () => {
      const lista = await salvos();
      expect(lista).toHaveLength(1);
      expect(lista[0]?.schedule.id).toBe(id);
      expect(lista[0]?.plan.rule).toEqual({ type: 'daily', times: ['13:00'] });
    });
  });
});
