// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { Food, MealType } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import { NutritionScreen } from './nutrition';

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho. Semana: seg 14 a dom 20.
const HOJE = '2026-12-16';
const SEGUNDA = '2026-12-14';
const DOMINGO_PASSADO = '2026-12-13';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-alimentacao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

/** Arroz: 100 g = 33,3 kcal, 2,5 g de proteína, 28 g de carboidrato, 0,3 g de gordura. */
async function cadastrarArroz(): Promise<Food> {
  return data.nutrition.saveFood(
    {
      id: crypto.randomUUID(),
      name: 'Arroz',
      baseQuantityMilli: 100_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 33_300, proteinMg: 2_500, carbsMg: 28_000, fatMg: 300 },
    },
    AGORA,
  );
}

/** Feijão: 100 g = 76 kcal, 4,8 g de proteína, 13,6 g de carboidrato, 0,5 g de gordura. */
async function cadastrarFeijao(): Promise<Food> {
  return data.nutrition.saveFood(
    {
      id: crypto.randomUUID(),
      name: 'Feijão',
      baseQuantityMilli: 100_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 76_000, proteinMg: 4_800, carbsMg: 13_600, fatMg: 500 },
    },
    AGORA,
  );
}

/** Grava direto no repositório uma refeição com um item. */
async function registrarRefeicao(
  dia: LocalDate,
  food: Food,
  quantidadeMilli: number,
  tipo: MealType = 'lunch',
): Promise<string> {
  const refeicao = await data.nutrition.createMeal(
    { mealType: tipo, occurredAtUtc: localToUtc(dia, '12:00', FUSO).utc, timeZoneId: FUSO },
    AGORA,
  );
  await data.nutrition.addItem(refeicao.id, food.id, quantidadeMilli);
  return refeicao.id;
}

/** Muda o valor de um campo e dispara input + change (Preact pode ouvir qualquer um). */
function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

/** Escolhe a opção de um <select> pelo texto visível. */
function escolher(select: HTMLElement, texto: string): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => o.textContent?.includes(texto));
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(select, opcao.value);
}

async function secao(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name: nome });
}

/** Espera um pouco para garantir que nada foi gravado depois de um clique. */
async function esperarUmPouco(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

describe('NutritionScreen — cadastro de alimento (H10)', () => {
  it('cadastra alimento convertendo a entrada decimal (vírgula) para inteiros escalados', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/nome do alimento/i), 'Iogurte');
    preencher(within(form).getByLabelText(/porção-base/i), '170');
    preencher(within(form).getByLabelText(/unidade/i), 'ml');
    preencher(within(form).getByLabelText(/kcal por porção/i), '95,5');
    preencher(within(form).getByLabelText(/proteína/i), '8,25');
    preencher(within(form).getByLabelText(/carboidrato/i), '12');
    preencher(within(form).getByLabelText(/gordura/i), '0,3');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    await waitFor(async () => {
      const [iogurte] = await data.nutrition.listFoods();
      expect(iogurte?.name).toBe('Iogurte');
      expect(iogurte?.baseQuantityMilli).toBe(170_000);
      expect(iogurte?.baseUnit).toBe('ml');
      expect(iogurte?.perBase).toEqual({ energyMilliKcal: 95_500, proteinMg: 8_250, carbsMg: 12_000, fatMg: 300 });
    });
  });

  it('aceita ponto como separador decimal e a unidade "unidade"', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/nome do alimento/i), 'Ovo');
    preencher(within(form).getByLabelText(/porção-base/i), '1');
    preencher(within(form).getByLabelText(/unidade/i), 'unit');
    preencher(within(form).getByLabelText(/kcal por porção/i), '71.5');
    preencher(within(form).getByLabelText(/proteína/i), '6.3');
    preencher(within(form).getByLabelText(/carboidrato/i), '0.4');
    preencher(within(form).getByLabelText(/gordura/i), '4.8');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    await waitFor(async () => {
      const [ovo] = await data.nutrition.listFoods();
      expect(ovo?.baseQuantityMilli).toBe(1_000);
      expect(ovo?.baseUnit).toBe('unit');
      expect(ovo?.perBase).toEqual({ energyMilliKcal: 71_500, proteinMg: 6_300, carbsMg: 400, fatMg: 4_800 });
    });
  });

  it('o alimento cadastrado aparece na lista de alimentos da refeição', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/nome do alimento/i), 'Banana');
    preencher(within(form).getByLabelText(/porção-base/i), '1');
    preencher(within(form).getByLabelText(/unidade/i), 'unit');
    preencher(within(form).getByLabelText(/kcal por porção/i), '89');
    preencher(within(form).getByLabelText(/proteína/i), '1,1');
    preencher(within(form).getByLabelText(/carboidrato/i), '23');
    preencher(within(form).getByLabelText(/gordura/i), '0,3');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    const refeicao = await secao(/registrar refeição/i);
    await waitFor(() => {
      const select = within(refeicao).getByRole('combobox', { name: /^alimento$/i }) as HTMLSelectElement;
      expect(Array.from(select.options).map((o) => o.textContent)).toContain('Banana');
    });
  });

  it('nome vazio mostra erro com role=alert e não grava', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/porção-base/i), '100');
    preencher(within(form).getByLabelText(/unidade/i), 'g');
    preencher(within(form).getByLabelText(/kcal por porção/i), '100');
    preencher(within(form).getByLabelText(/proteína/i), '0');
    preencher(within(form).getByLabelText(/carboidrato/i), '0');
    preencher(within(form).getByLabelText(/gordura/i), '0');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/nome do alimento é obrigatório/i);
    await esperarUmPouco();
    expect(await data.nutrition.listFoods()).toEqual([]);
  });

  it('kcal negativa mostra erro com role=alert e não grava', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/nome do alimento/i), 'Erro');
    preencher(within(form).getByLabelText(/porção-base/i), '100');
    preencher(within(form).getByLabelText(/unidade/i), 'g');
    preencher(within(form).getByLabelText(/kcal por porção/i), '-5');
    preencher(within(form).getByLabelText(/proteína/i), '0');
    preencher(within(form).getByLabelText(/carboidrato/i), '0');
    preencher(within(form).getByLabelText(/gordura/i), '0');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/energia/i);
    await esperarUmPouco();
    expect(await data.nutrition.listFoods()).toEqual([]);
  });

  it('porção-base zero mostra erro com role=alert e não grava', async () => {
    render(<NutritionScreen data={data} />);
    const form = await secao(/cadastrar alimento/i);

    preencher(within(form).getByLabelText(/nome do alimento/i), 'Erro');
    preencher(within(form).getByLabelText(/porção-base/i), '0');
    preencher(within(form).getByLabelText(/unidade/i), 'g');
    preencher(within(form).getByLabelText(/kcal por porção/i), '10');
    preencher(within(form).getByLabelText(/proteína/i), '0');
    preencher(within(form).getByLabelText(/carboidrato/i), '0');
    preencher(within(form).getByLabelText(/gordura/i), '0');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alimento/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/porção-base/i);
    await esperarUmPouco();
    expect(await data.nutrition.listFoods()).toEqual([]);
  });
});

describe('NutritionScreen — registrar refeição (H10)', () => {
  it('registra uma refeição com vários itens e suas quantidades', async () => {
    await cadastrarArroz();
    await cadastrarFeijao();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    escolher(within(form).getByRole('combobox', { name: /tipo de refeição/i }), 'Almoço');
    await waitFor(() => escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Arroz'));
    preencher(within(form).getByLabelText(/^quantidade$/i), '150');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));
    escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Feijão');
    preencher(within(form).getByLabelText(/^quantidade$/i), '80,5');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));
    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));

    await waitFor(async () => {
      const refeicoes = await data.nutrition.mealsOn(HOJE);
      expect(refeicoes).toHaveLength(1);
      expect(refeicoes[0]?.meal.mealType).toBe('lunch');
      const quantidades = refeicoes[0]?.items.map((i) => [i.foodNameSnapshot, i.consumedQuantityMilli]);
      expect(quantidades).toEqual(expect.arrayContaining([['Arroz', 150_000], ['Feijão', 80_500]]));
      expect(refeicoes[0]?.items).toHaveLength(2);
    });
  });

  it('refeição de nome livre grava o nome digitado', async () => {
    await cadastrarArroz();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    escolher(within(form).getByRole('combobox', { name: /tipo de refeição/i }), 'Outra');
    preencher(await within(form).findByLabelText(/nome da refeição/i), 'Ceia');
    await waitFor(() => escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Arroz'));
    preencher(within(form).getByLabelText(/^quantidade$/i), '50');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));
    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));

    await waitFor(async () => {
      const [refeicao] = await data.nutrition.mealsOn(HOJE);
      expect(refeicao?.meal.mealType).toBe('other');
      expect(refeicao?.meal.customName).toBe('Ceia');
    });
  });

  it('nome livre vazio mostra erro com role=alert e não grava', async () => {
    await cadastrarArroz();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    escolher(within(form).getByRole('combobox', { name: /tipo de refeição/i }), 'Outra');
    await within(form).findByLabelText(/nome da refeição/i);
    await waitFor(() => escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Arroz'));
    preencher(within(form).getByLabelText(/^quantidade$/i), '50');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));
    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/nome da refeição/i);
    await esperarUmPouco();
    expect(await data.nutrition.mealsOn(HOJE)).toEqual([]);
  });

  it('quantidade zero mostra erro com role=alert e não acrescenta o item', async () => {
    await cadastrarArroz();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    await waitFor(() => escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Arroz'));
    preencher(within(form).getByLabelText(/^quantidade$/i), '0');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/quantidade/i);
    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));
    await esperarUmPouco();
    expect(await data.nutrition.mealsOn(HOJE)).toEqual([]);
  });

  it('registrar refeição sem itens mostra erro com role=alert e não grava', async () => {
    await cadastrarArroz();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/item/i);
    await esperarUmPouco();
    expect(await data.nutrition.mealsOn(HOJE)).toEqual([]);
  });
});

describe('NutritionScreen — totais da ingestão informada (H10)', () => {
  it('mostra as kcal do dia arredondadas para inteiro e os macros com 1 casa', async () => {
    const arroz = await cadastrarArroz();
    // 150 g ⇒ 49.950 mkcal (50 kcal), 3.750 mg de proteína (3,8 g), 42.000 mg de carboidrato, 450 mg de gordura.
    await registrarRefeicao(HOJE, arroz, 150_000);
    render(<NutritionScreen data={data} />);

    const dia = await secao(/ingestão informada de hoje/i);
    await waitFor(() => expect(dia.textContent).toMatch(/\b50 kcal/));
    expect(dia.textContent).toMatch(/3,8 g/);
    expect(dia.textContent).toMatch(/42,0 g/);
    expect(dia.textContent).toMatch(/0,5 g/);
  });

  it('o total da semana soma segunda a domingo e ignora a semana anterior', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(DOMINGO_PASSADO, arroz, 100_000); // 33 kcal, fora da semana
    await registrarRefeicao(SEGUNDA, arroz, 200_000); // 66.600 mkcal
    await registrarRefeicao(HOJE, arroz, 150_000); // 49.950 mkcal ⇒ semana 116.550 ⇒ 117 kcal
    render(<NutritionScreen data={data} />);

    const semana = await secao(/ingestão informada da semana/i);
    await waitFor(() => expect(semana.textContent).toMatch(/\b117 kcal/));
    expect(semana.textContent).not.toMatch(/\b150 kcal/);
  });

  it('o total do dia se atualiza depois de registrar uma refeição', async () => {
    await cadastrarArroz();
    render(<NutritionScreen data={data} />);
    const form = await secao(/registrar refeição/i);

    await waitFor(() => escolher(within(form).getByRole('combobox', { name: /^alimento$/i }), 'Arroz'));
    preencher(within(form).getByLabelText(/^quantidade$/i), '150');
    fireEvent.click(within(form).getByRole('button', { name: /adicionar item/i }));
    fireEvent.click(within(form).getByRole('button', { name: /^registrar refeição$/i }));

    const dia = await secao(/ingestão informada de hoje/i);
    await waitFor(() => expect(dia.textContent).toMatch(/\b50 kcal/));
  });
});

describe('NutritionScreen — editar e remover item (H10)', () => {
  it('editar a quantidade de um item grava o novo valor e atualiza o total do dia', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000);
    render(<NutritionScreen data={data} />);

    const campo = await screen.findByLabelText(/quantidade de arroz/i);
    expect((campo as HTMLInputElement).value).toBe('150');
    preencher(campo, '200');
    fireEvent.click(screen.getByRole('button', { name: /salvar quantidade de arroz/i }));

    await waitFor(async () => {
      const [refeicao] = await data.nutrition.mealsOn(HOJE);
      expect(refeicao?.items[0]?.consumedQuantityMilli).toBe(200_000);
    });
    const dia = await secao(/ingestão informada de hoje/i);
    await waitFor(() => expect(dia.textContent).toMatch(/\b67 kcal/));
  });

  it('quantidade inválida na edição mostra erro com role=alert e não altera o item', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000);
    render(<NutritionScreen data={data} />);

    preencher(await screen.findByLabelText(/quantidade de arroz/i), '0');
    fireEvent.click(screen.getByRole('button', { name: /salvar quantidade de arroz/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/quantidade/i);
    await esperarUmPouco();
    const [refeicao] = await data.nutrition.mealsOn(HOJE);
    expect(refeicao?.items[0]?.consumedQuantityMilli).toBe(150_000);
  });

  it('remover um item não apaga a refeição', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000);
    render(<NutritionScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /remover arroz/i }));

    await waitFor(async () => {
      const refeicoes = await data.nutrition.mealsOn(HOJE);
      expect(refeicoes).toHaveLength(1);
      expect(refeicoes[0]?.items).toEqual([]);
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /remover arroz/i })).toBeNull());
  });
});

describe('NutritionScreen — modelos de refeição (H10)', () => {
  it('salva uma refeição do dia como modelo com o nome digitado', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000, 'breakfast');
    render(<NutritionScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /salvar como modelo/i }));
    preencher(await screen.findByLabelText(/nome do modelo/i), 'Café padrão');
    fireEvent.click(screen.getByRole('button', { name: /^salvar modelo$/i }));

    await waitFor(async () => {
      const [modelo] = await data.nutrition.listTemplates();
      expect(modelo?.name).toBe('Café padrão');
      expect(modelo?.mealType).toBe('breakfast');
      expect(modelo?.items.map((i) => i.defaultQuantityMilli)).toEqual([150_000]);
    });
  });

  it('nome de modelo vazio mostra erro com role=alert e não grava', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000, 'breakfast');
    render(<NutritionScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /salvar como modelo/i }));
    await screen.findByLabelText(/nome do modelo/i);
    fireEvent.click(screen.getByRole('button', { name: /^salvar modelo$/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/nome do modelo/i);
    await esperarUmPouco();
    expect(await data.nutrition.listTemplates()).toEqual([]);
  });

  it('registra um modelo com um toque, criando a refeição de hoje com os itens', async () => {
    const arroz = await cadastrarArroz();
    const origem = await registrarRefeicao(SEGUNDA, arroz, 150_000, 'breakfast');
    await data.nutrition.saveMealAsTemplate(origem, 'Café padrão', AGORA);
    render(<NutritionScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /registrar café padrão/i }));

    await waitFor(async () => {
      const refeicoes = await data.nutrition.mealsOn(HOJE);
      expect(refeicoes).toHaveLength(1);
      expect(refeicoes[0]?.meal.mealType).toBe('breakfast');
      expect(refeicoes[0]?.items.map((i) => i.consumedQuantityMilli)).toEqual([150_000]);
    });
    const dia = await secao(/ingestão informada de hoje/i);
    await waitFor(() => expect(dia.textContent).toMatch(/\b50 kcal/));
  });
});

describe('NutritionScreen — metas manuais opcionais (H10)', () => {
  it('os campos de meta começam vazios, sem valor nem sugestão', async () => {
    render(<NutritionScreen data={data} />);
    const metas = await secao(/metas/i);

    for (const rotulo of [/meta de kcal/i, /meta de proteína/i, /meta de carboidrato/i, /meta de gordura/i]) {
      const campo = within(metas).getByLabelText(rotulo) as HTMLInputElement;
      expect(campo.value).toBe('');
      expect(campo.placeholder).not.toMatch(/\d/);
    }
  });

  it('salva as metas preenchidas e deixa as outras sem valor', async () => {
    render(<NutritionScreen data={data} />);
    const metas = await secao(/metas/i);

    preencher(within(metas).getByLabelText(/meta de kcal/i), '2000');
    preencher(within(metas).getByLabelText(/meta de proteína/i), '120');
    fireEvent.click(within(metas).getByRole('button', { name: /salvar metas/i }));

    await waitFor(async () => {
      const metasGravadas = await data.nutrition.getGoals();
      expect(metasGravadas?.dailyEnergyKcal).toBe(2000);
      expect(metasGravadas?.dailyProteinG).toBe(120);
      expect(metasGravadas?.dailyCarbsG).toBeUndefined();
      expect(metasGravadas?.dailyFatG).toBeUndefined();
    });
  });

  it('as metas gravadas aparecem preenchidas ao abrir a tela', async () => {
    await data.nutrition.saveGoals({ dailyEnergyKcal: 1800 }, AGORA);
    render(<NutritionScreen data={data} />);
    const metas = await secao(/metas/i);

    await waitFor(() => expect((within(metas).getByLabelText(/meta de kcal/i) as HTMLInputElement).value).toBe('1800'));
  });

  it('meta de kcal zero mostra erro com role=alert e não grava', async () => {
    render(<NutritionScreen data={data} />);
    const metas = await secao(/metas/i);

    preencher(within(metas).getByLabelText(/meta de kcal/i), '0');
    fireEvent.click(within(metas).getByRole('button', { name: /salvar metas/i }));

    const alerta = await within(metas).findByRole('alert');
    expect(alerta.textContent).toMatch(/meta de kcal/i);
    await esperarUmPouco();
    expect(await data.nutrition.getGoals()).toBeUndefined();
  });

  it('esvaziar todas as metas e salvar remove as metas', async () => {
    await data.nutrition.saveGoals({ dailyEnergyKcal: 1800 }, AGORA);
    render(<NutritionScreen data={data} />);
    const metas = await secao(/metas/i);

    const campo = within(metas).getByLabelText(/meta de kcal/i) as HTMLInputElement;
    await waitFor(() => expect(campo.value).toBe('1800'));
    preencher(campo, '');
    fireEvent.click(within(metas).getByRole('button', { name: /salvar metas/i }));

    await waitFor(async () => expect(await data.nutrition.getGoals()).toBeUndefined());
  });
});

describe('NutritionScreen — dia completo (D-E3)', () => {
  it('marcar "dia completo" grava o dia de hoje e o botão fica pressionado', async () => {
    render(<NutritionScreen data={data} />);

    const botao = await screen.findByRole('button', { name: /dia completo/i });
    expect(botao.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(botao);

    await waitFor(async () => expect(await data.nutrition.completeDays(HOJE, HOJE)).toEqual([HOJE]));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /dia completo/i }).getAttribute('aria-pressed')).toBe('true'),
    );
  });

  it('desmarcar "dia completo" tira o dia de hoje da lista de dias completos', async () => {
    await data.nutrition.markDayComplete(HOJE, true, AGORA);
    render(<NutritionScreen data={data} />);

    const botao = await screen.findByRole('button', { name: /dia completo/i });
    await waitFor(() => expect(botao.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(botao);

    await waitFor(async () => expect(await data.nutrition.completeDays(HOJE, HOJE)).toEqual([]));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /dia completo/i }).getAttribute('aria-pressed')).toBe('false'),
    );
  });
});

describe('NutritionScreen — sem recomendação (H10)', () => {
  it('não mostra texto de déficit, superávit, meta recomendada ou TMB', async () => {
    const arroz = await cadastrarArroz();
    await registrarRefeicao(HOJE, arroz, 150_000);
    render(<NutritionScreen data={data} />);

    await secao(/metas/i);
    const dia = await secao(/ingestão informada de hoje/i);
    await waitFor(() => expect(dia.textContent).toMatch(/\b50 kcal/));

    const texto = document.body.textContent ?? '';
    expect(texto).not.toMatch(/déficit|deficit|superávit|superavit|recomend|sugerid|sugest|TMB|metabolismo basal/i);
  });
});
