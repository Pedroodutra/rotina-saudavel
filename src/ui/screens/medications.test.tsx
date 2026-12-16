// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { MedicationLogStatus } from '../../domain/medication';
import { MedicationsScreen } from './medications';

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;
const REMEDIO = 'Vitamina D';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-remedios-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

/** Remédio às 08:00 (já passou) e às 20:00 (ainda não chegou). */
async function cadastrarRemedio(): Promise<void> {
  await data.medication.create({ name: REMEDIO, instructions: '1 cápsula com água' }, { type: 'daily', times: ['08:00', '20:00'] }, HOJE);
}

function digitar(dentro: HTMLElement, rotulo: RegExp, valor: string): void {
  const campo = within(dentro).getByLabelText(rotulo);
  fireEvent.input(campo, { target: { value: valor } });
  fireEvent.change(campo, { target: { value: valor } });
}

function formNovo(): Promise<HTMLElement> {
  return screen.findByRole('form', { name: /novo remédio/i });
}

/** Item da lista "Meus remédios" que contém o nome. */
function itemDaLista(nome: string): Promise<HTMLElement> {
  return waitFor(() => {
    const lista = screen.getByRole('list', { name: /meus remédios/i });
    const item = within(lista)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes(nome));
    if (!item) throw new Error(`nenhum remédio "${nome}" na lista`);
    return item;
  });
}

/** Item da lista "Doses de hoje" com o nome e o horário. */
function doseDeHoje(nome: string, hora: string): Promise<HTMLElement> {
  return waitFor(() => {
    const lista = screen.getByRole('list', { name: /doses de hoje/i });
    const item = within(lista)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes(nome) && li.textContent.includes(hora));
    if (!item) throw new Error(`nenhuma dose ${nome} às ${hora}`);
    return item;
  });
}

async function planosSalvos() {
  return data.medication.listActive();
}

describe('MedicationsScreen — cadastro (H4)', () => {
  it('cadastra um remédio diário com nome, instrução livre e horários', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'Ômega 3');
    digitar(form, /instrução/i, 'depois do almoço, se lembrar');
    fireEvent.change(within(form).getByLabelText(/recorrência/i), { target: { value: 'daily' } });
    digitar(form, /horários/i, '08:00, 20:00');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const planos = await planosSalvos();
      expect(planos).toHaveLength(1);
      expect(planos[0]?.plan).toMatchObject({ name: 'Ômega 3', instructions: 'depois do almoço, se lembrar' });
      expect(planos[0]?.recurrence.rule).toEqual({ type: 'daily', times: ['08:00', '20:00'] });
    });
  });

  it('cadastra um remédio em dias da semana escolhidos', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'Ferro');
    fireEvent.change(within(form).getByLabelText(/recorrência/i), { target: { value: 'weekly_days' } });
    fireEvent.click(await within(form).findByRole('checkbox', { name: /segunda/i }));
    fireEvent.click(within(form).getByRole('checkbox', { name: /sexta/i }));
    digitar(form, /horários/i, '09:00');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const rule = (await planosSalvos())[0]?.recurrence.rule;
      expect(rule).toEqual({ type: 'weekly_days', days: [1, 5], times: ['09:00'] });
    });
  });

  it('cadastra um remédio a cada N dias', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'B12');
    fireEvent.change(within(form).getByLabelText(/recorrência/i), { target: { value: 'interval_days' } });
    digitar(form, /a cada quantos dias/i, '3');
    digitar(form, /horários/i, '07:30');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const rule = (await planosSalvos())[0]?.recurrence.rule;
      expect(rule).toEqual({ type: 'interval_days', everyDays: 3, times: ['07:30'] });
    });
  });

  it('grava início e fim quando informados', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'Antibiótico');
    digitar(form, /horários/i, '08:00');
    digitar(form, /início/i, '2026-12-16');
    digitar(form, /fim/i, '2026-12-22');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      expect((await planosSalvos())[0]?.plan).toMatchObject({ startsOn: '2026-12-16', endsOn: '2026-12-22' });
    });
  });

  it('início e fim são opcionais', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'Magnésio');
    digitar(form, /horários/i, '22:00');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => expect(await planosSalvos()).toHaveLength(1));
    const plano = (await planosSalvos())[0]?.plan;
    expect(plano?.startsOn).toBeUndefined();
    expect(plano?.endsOn).toBeUndefined();
  });

  it('sem nome mostra erro e não salva', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /horários/i, '08:00');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await planosSalvos()).toHaveLength(0);
  });

  it('o remédio cadastrado aparece na lista', async () => {
    render(<MedicationsScreen data={data} />);

    const form = await formNovo();
    digitar(form, /nome/i, 'Ômega 3');
    digitar(form, /horários/i, '08:00');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    expect(await itemDaLista('Ômega 3')).toBeTruthy();
  });
});

describe('MedicationsScreen — lista, edição e arquivo (H4)', () => {
  it('lista os remédios ativos com a instrução', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const item = await itemDaLista(REMEDIO);
    expect(item.textContent).toContain('1 cápsula com água');
  });

  it('editar a instrução cria nova revisão e mantém o registro antigo com o texto antigo', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    // Registra a dose das 08:00 antes de editar.
    const dose = await doseDeHoje(REMEDIO, '08:00');
    fireEvent.click(within(dose).getByRole('button', { name: new RegExp(`^Tomei ${REMEDIO} às 08:00`, 'i') }));
    await waitFor(async () => expect(await db.medicationLogs.count()).toBe(1));

    const item = await itemDaLista(REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: new RegExp(`editar ${REMEDIO}`, 'i') }));
    const form = await screen.findByRole('form', { name: new RegExp(`editar ${REMEDIO}`, 'i') });
    digitar(form, /instrução/i, '2 cápsulas com água');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const plano = (await planosSalvos())[0]?.plan;
      expect(plano?.instructions).toBe('2 cápsulas com água');
      expect(plano?.revision).toBe(2);
    });
    const [log] = await data.medication.logsBetween('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
    expect(log?.instructionsSnapshot).toBe('1 cápsula com água');
  });

  it('a lista mostra a instrução nova depois de editar', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const item = await itemDaLista(REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: new RegExp(`editar ${REMEDIO}`, 'i') }));
    const form = await screen.findByRole('form', { name: new RegExp(`editar ${REMEDIO}`, 'i') });
    digitar(form, /instrução/i, '2 cápsulas com água');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => expect((await itemDaLista(REMEDIO)).textContent).toContain('2 cápsulas com água'));
  });

  it('arquivar tira o remédio da lista e marca como arquivado', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const item = await itemDaLista(REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: new RegExp(`arquivar ${REMEDIO}`, 'i') }));

    await waitFor(async () => expect(await planosSalvos()).toHaveLength(0));
    const [arquivado] = await db.medicationPlans.toArray();
    expect(arquivado?.archivedAt).toBeDefined();
    await waitFor(() => {
      const lista = screen.queryByRole('list', { name: /meus remédios/i });
      expect(lista?.textContent ?? '').not.toContain(REMEDIO);
    });
  });
});

describe('MedicationsScreen — doses de hoje (H4)', () => {
  it('dose passada sem registro mostra "sem resposta registrada"', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '08:00');
    expect(dose.textContent).toMatch(/sem resposta registrada/i);
  });

  it('dose que ainda não chegou não mostra "sem resposta registrada"', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '20:00');
    expect(dose.textContent).not.toMatch(/sem resposta registrada/i);
  });

  it('nunca mostra "dose perdida"', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    await doseDeHoje(REMEDIO, '08:00');
    expect(document.body.textContent).not.toMatch(/perdid/i);
  });

  it('abrir a tela não grava nada automaticamente', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    await doseDeHoje(REMEDIO, '08:00');
    expect(await db.medicationLogs.count()).toBe(0);
  });

  it('os botões de dose têm aria-label com o nome do remédio e o horário', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '08:00');
    const rotulos = within(dose)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? '');
    expect(rotulos).toEqual(
      expect.arrayContaining([
        `Tomei ${REMEDIO} às 08:00`,
        `Tomei com atraso ${REMEDIO} às 08:00`,
        `Não tomei ${REMEDIO} às 08:00`,
      ]),
    );
  });

  it.each<[string, MedicationLogStatus]>([
    ['Tomei', 'taken'],
    ['Tomei com atraso', 'taken_late'],
    ['Não tomei', 'not_taken'],
  ])('tocar "%s" grava a dose como %s', async (rotulo, status) => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '08:00');
    fireEvent.click(within(dose).getByRole('button', { name: `${rotulo} ${REMEDIO} às 08:00` }));

    await waitFor(async () => {
      const logs = await db.medicationLogs.toArray();
      expect(logs).toHaveLength(1);
      expect(logs[0]?.status).toBe(status);
    });
  });

  it('depois de responder, a dose some de "sem resposta registrada" e perde os botões', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '08:00');
    fireEvent.click(within(dose).getByRole('button', { name: `Tomei ${REMEDIO} às 08:00` }));

    await waitFor(async () => {
      const atualizada = await doseDeHoje(REMEDIO, '08:00');
      expect(atualizada.textContent).not.toMatch(/sem resposta registrada/i);
      expect(within(atualizada).queryByRole('button', { name: `Tomei ${REMEDIO} às 08:00` })).toBeNull();
    });
  });

  it('marcar "Não tomei" nunca sugere dobrar a próxima dose', async () => {
    await cadastrarRemedio();
    render(<MedicationsScreen data={data} />);

    const dose = await doseDeHoje(REMEDIO, '08:00');
    fireEvent.click(within(dose).getByRole('button', { name: `Não tomei ${REMEDIO} às 08:00` }));

    await waitFor(async () => expect(await db.medicationLogs.count()).toBe(1));
    expect(document.body.textContent).not.toMatch(/dobr|dose dupla|em dobro/i);
  });
});
