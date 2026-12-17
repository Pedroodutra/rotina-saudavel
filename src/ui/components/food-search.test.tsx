// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { FOOD_SOURCE_LABEL, type CatalogFood } from '../../domain/food-catalog';
import { FoodSearch } from './food-search';

/**
 * T-306 (H16): busca no catálogo TACO.
 * Contrato de UI assumido:
 * - Campo "Buscar alimento" (rótulo próprio; nunca só "Alimento", D3-14).
 * - Com texto: lista `list` "Resultados da busca" (nome casa /resultados/i); cada
 *   alimento é um botão cujo nome começa pelo nome da TACO. Tocar chama `onPick`
 *   com o alimento do catálogo (com medidas).
 * - Busca vazia: lista "Usados recentemente" (nome casa /recentes/i) com os alimentos
 *   que já entraram numa refeição (`foodPrefs.lastUsedAtUtc`), do mais novo ao mais
 *   velho. Ajuste de peso sem uso (sem `lastUsedAtUtc`) não conta como recente.
 *   Sem recentes, nenhuma lista e nenhum alimento.
 * - Sem resultado: "Nenhum alimento encontrado".
 * - Sempre visível: "Fonte: TACO/NEPA-UNICAMP" e o botão secundário "Não achei o
 *   alimento", que chama `onNotFound`.
 */

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-busca-alimento-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
});

afterEach(async () => {
  cleanup();
  await db.delete();
  await data.eventQueue.delete();
});

function montar(extra: { onPick?: (f: CatalogFood) => void; onNotFound?: () => void } = {}) {
  const onPick = extra.onPick ?? vi.fn();
  const onNotFound = extra.onNotFound ?? vi.fn();
  render(<FoodSearch data={data} onPick={onPick} onNotFound={onNotFound} />);
  return { onPick, onNotFound };
}

async function buscar(texto: string): Promise<void> {
  const campo = (await screen.findByLabelText(/buscar alimento/i)) as HTMLInputElement;
  campo.value = texto;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function botao(nome: string): Promise<HTMLElement> {
  return screen.findByRole('button', { name: new RegExp(`^${escapar(nome)}`, 'i') });
}

function nomesNaLista(lista: HTMLElement): string[] {
  return within(lista)
    .getAllByRole('button')
    .map((b) => b.textContent?.trim() ?? '');
}

async function usado(foodRef: string, quando: string): Promise<void> {
  await db.foodPrefs.put({ foodRef, useCount: 1, lastUsedAtUtc: quando });
}

describe('FoodSearch: busca', () => {
  it('tem o campo "Buscar alimento"', async () => {
    montar();
    expect(await screen.findByLabelText(/buscar alimento/i)).toBeTruthy();
  });

  it('"arroz" acha "Arroz, tipo 1, cozido"', async () => {
    montar();
    await buscar('arroz');
    expect(await botao('Arroz, tipo 1, cozido')).toBeTruthy();
  });

  it('ignora acento, maiúscula e acha por pedaço: "FEIJ" acha "Feijão, carioca, cozido"', async () => {
    montar();
    await buscar('FEIJ');
    expect(await botao('Feijão, carioca, cozido')).toBeTruthy();
  });

  it('os resultados ficam na lista "Resultados da busca"', async () => {
    montar();
    await buscar('arroz');
    const lista = await screen.findByRole('list', { name: /resultados/i });
    expect(nomesNaLista(lista).some((n) => n.startsWith('Arroz, tipo 1, cozido'))).toBe(true);
  });

  it('alimento usado recentemente aparece primeiro nos resultados', async () => {
    await usado('taco:5', '2026-12-16T12:00:00.000Z'); // Arroz, tipo 2, cozido
    montar();
    await buscar('arroz');
    const lista = await screen.findByRole('list', { name: /resultados/i });
    expect(nomesNaLista(lista)[0]).toMatch(/^Arroz, tipo 2, cozido/);
  });

  it('tocar num resultado chama onPick com o alimento do catálogo', async () => {
    const { onPick } = montar();
    await buscar('arroz tipo 1 cozido');
    fireEvent.click(await botao('Arroz, tipo 1, cozido'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ ref: 'taco:3', name: 'Arroz, tipo 1, cozido' }));
  });

  it('o alimento escolhido já vem com as medidas curadas (ovo em unidade)', async () => {
    const { onPick } = montar();
    await buscar('ovo inteiro cozido');
    fireEvent.click(await botao('Ovo, de galinha, inteiro, cozido'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ ref: 'taco:488', defaultKind: 'unit' }));
  });

  it('sem resultado ⇒ "Nenhum alimento encontrado"', async () => {
    montar();
    await buscar('xyzwq');
    expect(await screen.findByText(/nenhum alimento encontrado/i)).toBeTruthy();
  });
});

describe('FoodSearch: busca vazia mostra os recentes', () => {
  it('lista "Usados recentemente", do mais novo ao mais velho', async () => {
    await usado('taco:3', '2026-12-15T12:00:00.000Z'); // Arroz, tipo 1, cozido
    await usado('taco:561', '2026-12-16T12:00:00.000Z'); // Feijão, carioca, cozido
    montar();
    const lista = await screen.findByRole('list', { name: /recentes/i });
    expect(nomesNaLista(lista).map((n) => n.split(/\s*[·(]/)[0])).toEqual(['Feijão, carioca, cozido', 'Arroz, tipo 1, cozido']);
  });

  it('peso ajustado sem uso não conta como recente', async () => {
    await usado('taco:3', '2026-12-15T12:00:00.000Z');
    await db.foodPrefs.put({ foodRef: 'taco:488', useCount: 0, measureGramsOverride: { unidade: 60 } });
    montar();
    const lista = await screen.findByRole('list', { name: /recentes/i });
    expect(nomesNaLista(lista)).toHaveLength(1);
  });

  it('tocar num recente chama onPick', async () => {
    await usado('taco:3', '2026-12-15T12:00:00.000Z');
    const { onPick } = montar();
    fireEvent.click(await botao('Arroz, tipo 1, cozido'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ ref: 'taco:3' }));
  });

  it('apagar o texto volta a mostrar os recentes', async () => {
    await usado('taco:3', '2026-12-15T12:00:00.000Z');
    montar();
    await buscar('feij');
    await screen.findByRole('list', { name: /resultados/i });
    await buscar('');
    expect(await screen.findByRole('list', { name: /recentes/i })).toBeTruthy();
  });

  it('sem recentes e sem texto, nenhum alimento aparece', async () => {
    montar();
    await screen.findByLabelText(/buscar alimento/i);
    await screen.findByText(FOOD_SOURCE_LABEL);
    expect(screen.queryByRole('list', { name: /recentes|resultados/i })).toBeNull();
  });
});

describe('FoodSearch: fonte e alimento próprio', () => {
  it('cita a fonte: "Fonte: TACO/NEPA-UNICAMP"', async () => {
    montar();
    expect(await screen.findByText(FOOD_SOURCE_LABEL)).toBeTruthy();
  });

  it('"Não achei o alimento" chama onNotFound', async () => {
    const { onNotFound } = montar();
    fireEvent.click(await screen.findByRole('button', { name: /não achei o alimento/i }));
    expect(onNotFound).toHaveBeenCalledTimes(1);
  });

  it('"Não achei o alimento" continua visível quando a busca não acha nada', async () => {
    montar();
    await buscar('xyzwq');
    await screen.findByText(/nenhum alimento encontrado/i);
    expect(screen.getByRole('button', { name: /não achei o alimento/i })).toBeTruthy();
  });

  it('"Não achei o alimento" vem depois da lista de resultados (opção secundária)', async () => {
    montar();
    await buscar('arroz');
    const lista = await screen.findByRole('list', { name: /resultados/i });
    const naoAchei = screen.getByRole('button', { name: /não achei o alimento/i });
    expect(lista.compareDocumentPosition(naoAchei) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
