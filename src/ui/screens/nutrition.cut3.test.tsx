// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { FOOD_SOURCE_LABEL } from '../../domain/food-catalog';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { NutritionScreen } from './nutrition';

/**
 * T-306 (H16): na Alimentação, a refeição é montada a partir do catálogo TACO.
 * Contrato de UI assumido (o mesmo dos testes de FoodSearch e PortionPicker):
 * - A busca ("Buscar alimento") fica na seção "Registrar refeição". Escolher um
 *   alimento abre a porção; "Adicionar à refeição" põe o item na lista "Itens da
 *   refeição"; "Registrar refeição" grava refeição + itens.
 * - "Salvar peso" grava o ajuste em `foodPrefs` para aquele alimento.
 * - "Não achei o alimento" leva ao cadastro próprio: o foco vai para "Nome do
 *   alimento", na seção "Cadastrar alimento", que continua visível e vem depois da busca.
 * - A tela cita "Fonte: TACO/NEPA-UNICAMP".
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-alimentacao-taco-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function secaoRegistrar(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /registrar refeição/i });
}

/** Busca, escolhe o alimento e espera a porção abrir. */
async function escolher(busca: string, nome: string): Promise<HTMLElement> {
  const secao = await secaoRegistrar();
  preencher(await within(secao).findByLabelText(/buscar alimento/i), busca);
  fireEvent.click(await within(secao).findByRole('button', { name: new RegExp(`^${escapar(nome)}`, 'i') }));
  await within(secao).findByLabelText(/unidade de medida/i);
  return secao;
}

function textoDe(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}

async function itensGravados() {
  return db.mealItems.toArray();
}

describe('NutritionScreen + TACO: aceite do arroz (H16)', () => {
  it('buscar "arroz", escolher "Arroz, tipo 1, cozido" e digitar 100 g mostra 128 kcal e os macros', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('arroz', 'Arroz, tipo 1, cozido');
    preencher(within(secao).getByLabelText(/^quantidade em gramas/i), '100');
    const t = textoDe(secao);
    expect(t).toContain('128 kcal');
    expect(t).toMatch(/prote[íi]na\D*2,5 g/i);
    expect(t).toMatch(/carboidrato\D*28,1 g/i);
    expect(t).toMatch(/gordura\D*0,2 g/i);
  });

  it('adicionar e registrar grava a refeição com 128 kcal, 2,5 / 28,1 / 0,2 g', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('arroz', 'Arroz, tipo 1, cozido');
    preencher(within(secao).getByLabelText(/^quantidade em gramas/i), '100');
    fireEvent.click(within(secao).getByRole('button', { name: /adicionar à refeição/i }));
    fireEvent.click(within(secao).getByRole('button', { name: /^registrar refeição$/i }));
    await waitFor(async () => {
      expect(await itensGravados()).toEqual([
        expect.objectContaining({
          foodId: 'taco:3',
          foodNameSnapshot: 'Arroz, tipo 1, cozido',
          consumedQuantityMilli: 100_000,
          totals: expect.objectContaining({ energyMilliKcal: 128_000, proteinMg: 2_500, carbsMg: 28_100, fatMg: 200 }),
        }),
      ]);
    });
  });

  it('o item do catálogo aparece em "Itens da refeição" antes de registrar', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('arroz', 'Arroz, tipo 1, cozido');
    preencher(within(secao).getByLabelText(/^quantidade em gramas/i), '100');
    fireEvent.click(within(secao).getByRole('button', { name: /adicionar à refeição/i }));
    const lista = await within(secao).findByRole('list', { name: /itens da refeição/i });
    expect(textoDe(lista)).toContain('Arroz, tipo 1, cozido');
  });

  it('o alimento usado vira recente: na próxima abertura aparece com a busca vazia', async () => {
    const { unmount } = render(<NutritionScreen data={data} />);
    const secao = await escolher('arroz', 'Arroz, tipo 1, cozido');
    preencher(within(secao).getByLabelText(/^quantidade em gramas/i), '100');
    fireEvent.click(within(secao).getByRole('button', { name: /adicionar à refeição/i }));
    fireEvent.click(within(secao).getByRole('button', { name: /^registrar refeição$/i }));
    await waitFor(async () => expect(await itensGravados()).toHaveLength(1));
    unmount();

    render(<NutritionScreen data={data} />);
    const recentes = await within(await secaoRegistrar()).findByRole('list', { name: /recentes/i });
    expect(textoDe(recentes)).toContain('Arroz, tipo 1, cozido');
  });
});

describe('NutritionScreen + TACO: aceite do ovo (H16)', () => {
  it('2 unidades com a unidade ajustada para 60 g ⇒ grava 120 g e os nutrientes de 120 g', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('ovo inteiro cozido', 'Ovo, de galinha, inteiro, cozido');
    preencher(within(secao).getByLabelText(/^peso de 1 unidade/i), '60');
    fireEvent.click(within(secao).getByRole('button', { name: /salvar peso/i }));
    preencher(within(secao).getByLabelText(/^quantidade de unidades/i), '2');
    fireEvent.click(within(secao).getByRole('button', { name: /adicionar à refeição/i }));
    fireEvent.click(within(secao).getByRole('button', { name: /^registrar refeição$/i }));
    await waitFor(async () => {
      expect(await itensGravados()).toEqual([
        expect.objectContaining({
          foodId: 'taco:488',
          consumedQuantityMilli: 120_000,
          totals: expect.objectContaining({ energyMilliKcal: 175_200, proteinMg: 15_960, carbsMg: 720, fatMg: 11_400 }),
          portionSnapshot: expect.objectContaining({ measureId: 'unidade', countMilli: 2_000, gramsPerMeasure: 60, approximate: true }),
        }),
      ]);
    });
  });

  it('"Salvar peso" fica gravado para aquele alimento', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('ovo inteiro cozido', 'Ovo, de galinha, inteiro, cozido');
    preencher(within(secao).getByLabelText(/^peso de 1 unidade/i), '60');
    fireEvent.click(within(secao).getByRole('button', { name: /salvar peso/i }));
    await waitFor(async () => {
      expect((await data.foodCatalog.prefs('taco:488'))?.measureGramsOverride).toEqual({ unidade: 60 });
    });
  });

  it('o peso salvo volta na próxima vez: "1 unidade ≈ 60 g"', async () => {
    await data.foodCatalog.saveMeasureGrams('taco:488', 'unidade', 60);
    render(<NutritionScreen data={data} />);
    const secao = await escolher('ovo inteiro cozido', 'Ovo, de galinha, inteiro, cozido');
    expect(textoDe(secao)).toMatch(/1 unidade ≈ 60 g/);
  });

  it('o rótulo "aproximado" aparece na porção', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('ovo inteiro cozido', 'Ovo, de galinha, inteiro, cozido');
    expect(textoDe(secao)).toMatch(/aproximado/i);
  });
});

describe('NutritionScreen + TACO: fonte e alimento próprio', () => {
  it('cita "Fonte: TACO/NEPA-UNICAMP" na seção de registrar refeição', async () => {
    render(<NutritionScreen data={data} />);
    expect(await within(await secaoRegistrar()).findByText(FOOD_SOURCE_LABEL)).toBeTruthy();
  });

  it('a busca do catálogo aparece mesmo sem nenhum alimento próprio cadastrado', async () => {
    render(<NutritionScreen data={data} />);
    expect(await within(await secaoRegistrar()).findByLabelText(/buscar alimento/i)).toBeTruthy();
  });

  it('o cadastro próprio continua visível, depois da busca (opção secundária)', async () => {
    render(<NutritionScreen data={data} />);
    const busca = await within(await secaoRegistrar()).findByLabelText(/buscar alimento/i);
    const cadastro = await screen.findByRole('region', { name: /cadastrar alimento/i });
    expect(busca.compareDocumentPosition(cadastro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('"Não achei o alimento" leva ao cadastro próprio (foco em "Nome do alimento")', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await secaoRegistrar();
    fireEvent.click(await within(secao).findByRole('button', { name: /não achei o alimento/i }));
    const cadastro = await screen.findByRole('region', { name: /cadastrar alimento/i });
    await waitFor(() => expect(document.activeElement).toBe(within(cadastro).getByLabelText(/nome do alimento/i)));
  });

  it('cancelar a porção não acrescenta nada à refeição', async () => {
    render(<NutritionScreen data={data} />);
    const secao = await escolher('arroz', 'Arroz, tipo 1, cozido');
    fireEvent.click(within(secao).getByRole('button', { name: /cancelar/i }));
    await waitFor(() => expect(within(secao).queryByLabelText(/unidade de medida/i)).toBeNull());
    expect(within(secao).queryByRole('list', { name: /itens da refeição/i })).toBeNull();
  });
});
