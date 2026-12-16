// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { CYCLE_NOTES_MAX_LENGTH, CYCLE_SYMPTOMS, type CycleEntry, type CycleSymptom } from '../../domain/cycle';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { CycleScreen } from './cycle';

/*
 * Contrato de UI da tela de Ciclo (H12), fixado aqui para os devs:
 * - módulo desligado: texto explicando que "O módulo Ciclo está desligado" e que se liga em Ajustes;
 *   sem formulário e sem registros na tela;
 * - módulo ligado: texto fixo "não prevê ovulação nem fase e não recomenda nada";
 * - região (section com heading) "Novo registro" (em edição: "Editar registro") com:
 *   - checkbox "Início do sangramento" (marcado ⇒ bleeding_start; desmarcado ⇒ daily_log);
 *   - campo de data "Data" (padrão: hoje, AAAA-MM-DD);
 *   - fieldset/grupo "Sintomas" com 9 checkboxes (SINTOMAS abaixo);
 *   - select "Energia (1 a 5)" com a opção "Não informar" (value "") e "1".."5";
 *   - textarea "Observação" (máx. 2000 caracteres);
 *   - botão "Salvar registro" (em edição: "Salvar alterações" + "Cancelar edição");
 * - região "Registros": lista (listitem) com o tipo ("Início do sangramento" / "Registro do dia"),
 *   os sintomas em pt-BR, "Energia N" e a observação; botões "Editar…" e "Remover…" por item;
 *   lista vazia: "Nenhum registro ainda.";
 * - nenhum cálculo de fase/previsão; erros com role="alert".
 */

const SINTOMAS: Record<CycleSymptom, string> = {
  cramps: 'Cólica',
  headache: 'Dor de cabeça',
  bloating: 'Inchaço',
  breast_tenderness: 'Sensibilidade nos seios',
  mood_changes: 'Mudanças de humor',
  fatigue: 'Cansaço',
  acne: 'Acne',
  nausea: 'Náusea',
  back_pain: 'Dor nas costas',
};

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const ONTEM = '2026-12-15';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-ciclo-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
});

async function ligar(): Promise<void> {
  await data.cycle.enable(AGORA);
}

async function gravar(entry: Omit<CycleEntry, 'id' | 'createdAtUtc'>): Promise<CycleEntry> {
  return data.cycle.save(entry, AGORA);
}

/** Muda o valor de um campo e dispara input + change (Preact pode ouvir qualquer um). */
function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function formulario(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /novo registro|editar registro/i });
}

async function registros(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^registros$/i });
}

/** Espera um pouco para garantir que nada foi gravado depois de um clique. */
async function esperarUmPouco(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

const SEM_PREVISAO =
  /fase (folicular|lútea|lutea|menstrual|ovulatória)|período fértil|janela fértil|próxima menstruação|próximo ciclo|previs(ão|to)|dia \d+ do ciclo|ovulação em/i;
const SEM_RECOMENDACAO = /recomendamos|recomendado|você deveria|sugerimos|evite|treine (menos|mais)/i;

describe('CycleScreen — módulo desligado (H12)', () => {
  it('desligado por padrão: explica e não mostra formulário', async () => {
    render(<CycleScreen data={data} />);

    expect(await screen.findByText(/o módulo ciclo está desligado/i)).toBeTruthy();
    expect(document.body.textContent ?? '').toMatch(/ajustes/i);
    expect(screen.queryByRole('region', { name: /novo registro/i })).toBeNull();
    expect(screen.queryByLabelText(/início do sangramento/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /salvar registro/i })).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('desligar esconde os registros já gravados (sem apagá-los)', async () => {
    await ligar();
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['acne'], notes: 'nota secreta' });
    await data.cycle.disable();
    render(<CycleScreen data={data} />);

    expect(await screen.findByText(/o módulo ciclo está desligado/i)).toBeTruthy();
    expect(screen.queryByText(/nota secreta/i)).toBeNull();
    expect(screen.queryByRole('region', { name: /^registros$/i })).toBeNull();
    expect(await db.cycleEntries.count()).toBe(1);
  });
});

describe('CycleScreen — texto fixo e sem previsão (H12)', () => {
  it('mostra o texto fixo de que não prevê ovulação nem fase e não recomenda nada', async () => {
    await ligar();
    render(<CycleScreen data={data} />);

    expect(await screen.findByText(/não prevê ovulação nem fase e não recomenda nada/i)).toBeTruthy();
  });

  it('com vários inícios de sangramento, não calcula fase, duração do ciclo nem previsão', async () => {
    await ligar();
    await gravar({ entryType: 'bleeding_start', occurredOn: '2026-11-18', symptoms: [] });
    await gravar({ entryType: 'bleeding_start', occurredOn: HOJE, symptoms: ['cramps'], energyLevel: 2 });
    render(<CycleScreen data={data} />);

    const lista = await registros();
    await waitFor(() => expect(within(lista).getAllByRole('listitem')).toHaveLength(2));
    const texto = document.body.textContent ?? '';
    expect(texto).not.toMatch(SEM_PREVISAO);
    expect(texto).not.toMatch(SEM_RECOMENDACAO);
    expect(texto).not.toMatch(/28 dias|duração (média )?do ciclo/i);
  });
});

describe('CycleScreen — formulário (H12)', () => {
  it('tem data (padrão hoje), início do sangramento, os 9 sintomas, energia 1–5 e observação', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    expect((within(form).getByLabelText(/^data$/i) as HTMLInputElement).value).toBe(HOJE);
    expect(within(form).getByRole('checkbox', { name: /início do sangramento/i })).toBeTruthy();

    const grupo = within(form).getByRole('group', { name: /sintomas/i });
    const caixas = within(grupo).getAllByRole('checkbox');
    expect(caixas).toHaveLength(CYCLE_SYMPTOMS.length);
    for (const s of CYCLE_SYMPTOMS) {
      expect(within(grupo).getByRole('checkbox', { name: SINTOMAS[s] })).toBeTruthy();
    }

    const energia = within(form).getByLabelText(/energia/i) as HTMLSelectElement;
    const valores = Array.from(energia.options).map((o) => o.value);
    expect(valores).toEqual(['', '1', '2', '3', '4', '5']);
    expect(energia.value).toBe('');
    expect(Array.from(energia.options)[0]?.textContent).toMatch(/não informar/i);

    expect(within(form).getByLabelText(/observação/i).tagName).toBe('TEXTAREA');
    expect(within(form).getByRole('button', { name: /salvar registro/i })).toBeTruthy();
  });

  it('registra um início do sangramento com sintomas, energia e observação (cifrado no repositório)', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    preencher(within(form).getByLabelText(/^data$/i), ONTEM);
    fireEvent.click(within(form).getByRole('checkbox', { name: /início do sangramento/i }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Cólica' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Cansaço' }));
    preencher(within(form).getByLabelText(/energia/i), '2');
    preencher(within(form).getByLabelText(/observação/i), 'Dia puxado');
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    await waitFor(async () => {
      const [registro] = await data.cycle.list();
      expect(registro).toMatchObject({
        entryType: 'bleeding_start',
        occurredOn: ONTEM,
        energyLevel: 2,
        notes: 'Dia puxado',
      });
      expect([...(registro?.symptoms ?? [])].sort()).toEqual(['cramps', 'fatigue']);
    });
  });

  it('sem marcar início do sangramento grava um registro do dia, sem energia nem observação', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    fireEvent.click(within(form).getByRole('checkbox', { name: 'Dor de cabeça' }));
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    await waitFor(async () => {
      const [registro] = await data.cycle.list();
      expect(registro?.entryType).toBe('daily_log');
      expect(registro?.occurredOn).toBe(HOJE);
      expect(registro?.symptoms).toEqual(['headache']);
      expect(registro?.energyLevel).toBeUndefined();
      expect(registro?.notes ?? '').toBe('');
    });
  });

  it('depois de salvar, o registro aparece na lista e o formulário volta ao padrão', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    fireEvent.click(within(form).getByRole('checkbox', { name: /início do sangramento/i }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Inchaço' }));
    preencher(within(form).getByLabelText(/energia/i), '4');
    preencher(within(form).getByLabelText(/observação/i), 'Tudo certo');
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    const lista = await registros();
    const item = await within(lista).findByRole('listitem');
    expect(item.textContent).toMatch(/início do sangramento/i);
    expect(item.textContent).toMatch(/inchaço/i);
    expect(item.textContent).toMatch(/energia\D*4/i);
    expect(item.textContent).toMatch(/tudo certo/i);

    const novo = await formulario();
    await waitFor(() => {
      expect((within(novo).getByLabelText(/observação/i) as HTMLTextAreaElement).value).toBe('');
      expect((within(novo).getByRole('checkbox', { name: 'Inchaço' }) as HTMLInputElement).checked).toBe(false);
    });
  });

  it('aceita observação com exatamente 2000 caracteres', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    preencher(within(form).getByLabelText(/observação/i), 'a'.repeat(CYCLE_NOTES_MAX_LENGTH));
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    await waitFor(async () => {
      const [registro] = await data.cycle.list();
      expect(registro?.notes).toHaveLength(CYCLE_NOTES_MAX_LENGTH);
    });
  });
});

describe('CycleScreen — erros (H12)', () => {
  it('observação com mais de 2000 caracteres: alerta e nada gravado', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    preencher(within(form).getByLabelText(/observação/i), 'a'.repeat(CYCLE_NOTES_MAX_LENGTH + 1));
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/2000|observação/i);
    await esperarUmPouco();
    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('data vazia: alerta e nada gravado', async () => {
    await ligar();
    render(<CycleScreen data={data} />);
    const form = await formulario();

    preencher(within(form).getByLabelText(/^data$/i), '');
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/data/i);
    await esperarUmPouco();
    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('falha do repositório ao salvar aparece com role="alert"', async () => {
    await ligar();
    vi.spyOn(data.cycle, 'save').mockRejectedValue(new Error('O módulo Ciclo está desligado: ligue-o antes de registrar.'));
    render(<CycleScreen data={data} />);
    const form = await formulario();

    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/desligado/i);
  });

  it('falha ao carregar os registros aparece com role="alert"', async () => {
    await ligar();
    vi.spyOn(data.cycle, 'list').mockRejectedValue(new Error('falha ao decifrar'));
    render(<CycleScreen data={data} />);

    expect((await screen.findByRole('alert')).textContent).toMatch(/\S/);
  });
});

describe('CycleScreen — lista, editar e remover (H12)', () => {
  it('lista vazia mostra "Nenhum registro ainda."', async () => {
    await ligar();
    render(<CycleScreen data={data} />);

    const lista = await registros();
    expect(within(lista).getByText(/nenhum registro ainda/i)).toBeTruthy();
  });

  it('lista os registros mais recentes primeiro, com tipo e sintomas em português', async () => {
    await ligar();
    await gravar({ entryType: 'bleeding_start', occurredOn: '2026-12-01', symptoms: ['back_pain'] });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['nausea', 'mood_changes'], energyLevel: 3 });
    render(<CycleScreen data={data} />);

    const lista = await registros();
    const itens = await within(lista).findAllByRole('listitem');
    expect(itens).toHaveLength(2);
    expect(itens[0]?.textContent).toMatch(/registro do dia/i);
    expect(itens[0]?.textContent).toMatch(/náusea/i);
    expect(itens[0]?.textContent).toMatch(/mudanças de humor/i);
    expect(itens[0]?.textContent).toMatch(/energia\D*3/i);
    expect(itens[1]?.textContent).toMatch(/início do sangramento/i);
    expect(itens[1]?.textContent).toMatch(/dor nas costas/i);
    expect(itens[1]?.textContent).not.toMatch(/back_pain/);
  });

  it('editar preenche o formulário e salva no mesmo registro (sem duplicar)', async () => {
    await ligar();
    const salvo = await gravar({
      entryType: 'daily_log',
      occurredOn: ONTEM,
      symptoms: ['acne'],
      energyLevel: 3,
      notes: 'antes',
    });
    render(<CycleScreen data={data} />);

    const lista = await registros();
    const item = await within(lista).findByRole('listitem');
    fireEvent.click(within(item).getByRole('button', { name: /^editar/i }));

    const form = await screen.findByRole('region', { name: /editar registro/i });
    await waitFor(() => {
      expect((within(form).getByLabelText(/^data$/i) as HTMLInputElement).value).toBe(ONTEM);
      expect((within(form).getByRole('checkbox', { name: 'Acne' }) as HTMLInputElement).checked).toBe(true);
      expect((within(form).getByLabelText(/energia/i) as HTMLSelectElement).value).toBe('3');
      expect((within(form).getByLabelText(/observação/i) as HTMLTextAreaElement).value).toBe('antes');
    });

    fireEvent.click(within(form).getByRole('checkbox', { name: 'Acne' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Cólica' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: /início do sangramento/i }));
    preencher(within(form).getByLabelText(/energia/i), '5');
    preencher(within(form).getByLabelText(/observação/i), 'depois');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alterações/i }));

    await waitFor(async () => {
      const todos = await data.cycle.list();
      expect(todos).toHaveLength(1);
      expect(todos[0]).toMatchObject({
        id: salvo.id,
        entryType: 'bleeding_start',
        occurredOn: ONTEM,
        symptoms: ['cramps'],
        energyLevel: 5,
        notes: 'depois',
        createdAtUtc: salvo.createdAtUtc,
      });
    });
  });

  it('cancelar a edição não altera o registro e volta ao formulário novo', async () => {
    await ligar();
    await gravar({ entryType: 'daily_log', occurredOn: ONTEM, symptoms: ['acne'], notes: 'antes' });
    render(<CycleScreen data={data} />);

    const item = await within(await registros()).findByRole('listitem');
    fireEvent.click(within(item).getByRole('button', { name: /^editar/i }));
    const form = await screen.findByRole('region', { name: /editar registro/i });
    preencher(within(form).getByLabelText(/observação/i), 'mudou');
    fireEvent.click(within(form).getByRole('button', { name: /cancelar edição/i }));

    expect(await screen.findByRole('region', { name: /novo registro/i })).toBeTruthy();
    await esperarUmPouco();
    const [registro] = await data.cycle.list();
    expect(registro?.notes).toBe('antes');
  });

  it('remover apaga só aquele registro e some da lista', async () => {
    await ligar();
    await gravar({ entryType: 'daily_log', occurredOn: ONTEM, symptoms: [], notes: 'fica' });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [], notes: 'sai' });
    render(<CycleScreen data={data} />);

    const lista = await registros();
    await waitFor(() => expect(within(lista).getAllByRole('listitem')).toHaveLength(2));
    const alvo = within(lista)
      .getAllByRole('listitem')
      .find((li) => /sai/.test(li.textContent ?? ''));
    if (!alvo) throw new Error('registro "sai" não encontrado');
    fireEvent.click(within(alvo).getByRole('button', { name: /^remover/i }));

    await waitFor(async () => {
      const restantes = await data.cycle.list();
      expect(restantes.map((r) => r.notes)).toEqual(['fica']);
    });
    await waitFor(() => expect(screen.queryByText(/^sai$/)).toBeNull());
    expect(within(await registros()).getAllByRole('listitem')).toHaveLength(1);
  });
});
