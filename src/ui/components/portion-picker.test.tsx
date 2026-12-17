// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RotinaDB } from '../../data/db';
import { FoodCatalogRepository } from '../../data/repositories/food-catalog-repo';
import type { CatalogFood, Portion } from '../../domain/food-catalog';
import { PortionPicker } from './portion-picker';

/**
 * T-306 (H16): quantidade + unidade coerente, com kcal e macros da porção na hora.
 * Contrato de UI assumido:
 * - <select> "Unidade de medida" com as medidas do alimento (pelo rótulo: "unidade",
 *   "escumadeira cheia"…), "gramas (g)" e, nos líquidos, "mililitros (ml)". Começa na
 *   unidade padrão do alimento (contado ⇒ a 1ª medida; arroz ⇒ gramas; leite ⇒ ml).
 * - Campo de quantidade com rótulo "Quantidade de unidades" (medida), "Quantidade em
 *   gramas" ou "Quantidade em ml" — nunca só "Quantidade" (D3-14). Aceita vírgula.
 * - Cada medida mostra o peso: "1 unidade ≈ 50 g (aproximado)".
 * - Ajuste do peso: campo "Peso de 1 <medida> (g)" + botão "Salvar peso", que chama
 *   `onSaveMeasureGrams(id, gramas)` e passa a valer na conta.
 * - Valores da porção na hora: "<n> kcal" e Proteína/Carboidrato/Gordura em "n,n g"
 *   (mesma formatação da Alimentação).
 * - "Adicionar à refeição" chama `onConfirm(porção)`; quantidade vazia ou 0 ⇒ aviso
 *   (`alert`) e nada é chamado. "Cancelar" chama `onCancel`.
 */

let catalogo: readonly CatalogFood[];

beforeAll(async () => {
  const db = new RotinaDB(`teste-porcao-${crypto.randomUUID()}`);
  catalogo = await new FoodCatalogRepository(db).catalog();
  await db.delete();
});

afterEach(() => {
  cleanup();
});

function alimento(ref: string): CatalogFood {
  const f = catalogo.find((x) => x.ref === ref);
  if (!f) throw new Error(`sem ${ref} no catálogo`);
  return f;
}

const ARROZ = 'taco:3';
const OVO = 'taco:488';

function montar(ref: string, extra: { gramsOverride?: Record<string, number> } = {}) {
  const onConfirm = vi.fn<(p: Portion) => void>();
  const onSaveMeasureGrams = vi.fn<(id: string, g: number) => void>();
  const onCancel = vi.fn<() => void>();
  render(
    <PortionPicker
      food={alimento(ref)}
      {...(extra.gramsOverride ? { gramsOverride: extra.gramsOverride } : {})}
      onConfirm={onConfirm}
      onSaveMeasureGrams={onSaveMeasureGrams}
      onCancel={onCancel}
    />,
  );
  return { onConfirm, onSaveMeasureGrams, onCancel };
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function unidade(): HTMLSelectElement {
  return screen.getByLabelText(/unidade de medida/i) as HTMLSelectElement;
}

function escolherUnidade(texto: string): void {
  const opcao = Array.from(unidade().options).find((o) => o.textContent?.toLowerCase().includes(texto.toLowerCase()));
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(unidade(), opcao.value);
}

function quantidade(): HTMLElement {
  return screen.getByLabelText(/^quantidade (de|em) /i);
}

function selecionada(): string {
  const s = unidade();
  return s.options[s.selectedIndex]?.textContent ?? '';
}

function adicionar(): void {
  fireEvent.click(screen.getByRole('button', { name: /adicionar à refeição/i }));
}

function texto(): string {
  return document.body.textContent?.replace(/\s+/g, ' ') ?? '';
}

describe('PortionPicker: unidade coerente', () => {
  it('ovo começa em "unidade"', () => {
    montar(OVO);
    expect(selecionada()).toMatch(/unidade/i);
  });

  it('arroz começa em gramas', () => {
    montar(ARROZ);
    expect(selecionada()).toMatch(/gramas/i);
  });

  it('leite começa em ml', () => {
    const leite = catalogo.find((f) => f.group === 'Leite e derivados' && f.defaultKind === 'ml');
    if (!leite) throw new Error('sem leite em ml no catálogo');
    montar(leite.ref);
    expect(selecionada()).toMatch(/ml/i);
  });

  it('arroz oferece as medidas caseiras (escumadeira) e gramas', () => {
    montar(ARROZ);
    const opcoes = Array.from(unidade().options).map((o) => o.textContent ?? '');
    expect(opcoes.some((o) => /escumadeira/i.test(o))).toBe(true);
    expect(opcoes.some((o) => /gramas/i.test(o))).toBe(true);
  });

  it('ovo pode ser trocado para gramas', () => {
    montar(OVO);
    escolherUnidade('gramas');
    expect(screen.getByLabelText(/^quantidade em gramas/i)).toBeTruthy();
  });

  it('em unidade, o campo se chama "Quantidade de unidades"', () => {
    montar(OVO);
    expect(screen.getByLabelText(/^quantidade de unidades/i)).toBeTruthy();
  });

  it('nenhum campo se chama só "Quantidade" (D3-14)', () => {
    montar(ARROZ);
    expect(screen.getByLabelText(/^quantidade em gramas/i)).toBeTruthy();
    expect(screen.queryByLabelText(/^quantidade$/i)).toBeNull();
  });
});

describe('PortionPicker: peso da medida aproximado', () => {
  it('mostra "1 unidade ≈ 50 g" no ovo', () => {
    montar(OVO);
    expect(texto()).toMatch(/1 unidade ≈ 50 g/);
  });

  it('marca o peso como "aproximado"', () => {
    montar(OVO);
    expect(texto()).toMatch(/aproximado/i);
  });

  it('o peso ajustado pela pessoa aparece no lugar do curado', () => {
    montar(OVO, { gramsOverride: { unidade: 60 } });
    expect(texto()).toMatch(/1 unidade ≈ 60 g/);
  });

  it('"Salvar peso" chama onSaveMeasureGrams com a medida e as gramas', () => {
    const { onSaveMeasureGrams } = montar(OVO);
    preencher(screen.getByLabelText(/^peso de 1 unidade/i), '60');
    fireEvent.click(screen.getByRole('button', { name: /salvar peso/i }));
    expect(onSaveMeasureGrams).toHaveBeenCalledWith('unidade', 60);
  });

  it('peso 0 não é salvo e mostra o aviso', () => {
    const { onSaveMeasureGrams } = montar(OVO);
    preencher(screen.getByLabelText(/^peso de 1 unidade/i), '0');
    fireEvent.click(screen.getByRole('button', { name: /salvar peso/i }));
    expect(onSaveMeasureGrams).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('PortionPicker: kcal e macros na hora', () => {
  it('aceite H16: arroz 100 g ⇒ 128 kcal', () => {
    montar(ARROZ);
    preencher(quantidade(), '100');
    expect(texto()).toContain('128 kcal');
  });

  it('aceite H16: arroz 100 g ⇒ proteína 2,5 g, carboidrato 28,1 g e gordura 0,2 g', () => {
    montar(ARROZ);
    preencher(quantidade(), '100');
    expect(texto()).toMatch(/prote[íi]na\D*2,5 g/i);
    expect(texto()).toMatch(/carboidrato\D*28,1 g/i);
    expect(texto()).toMatch(/gordura\D*0,2 g/i);
  });

  it('muda na hora com a quantidade (arroz 150 g ⇒ 192 kcal)', () => {
    montar(ARROZ);
    preencher(quantidade(), '150');
    expect(texto()).toContain('192 kcal');
  });

  it('aceita vírgula (arroz 50,5 g ⇒ 65 kcal)', () => {
    montar(ARROZ);
    preencher(quantidade(), '50,5');
    expect(texto()).toContain('65 kcal');
  });

  it('medida caseira: 1 escumadeira cheia de arroz (≈ 90 g) ⇒ 115 kcal', () => {
    montar(ARROZ);
    escolherUnidade('escumadeira');
    preencher(quantidade(), '1');
    expect(texto()).toContain('115 kcal');
  });

  it('2 ovos com o peso ajustado para 60 g ⇒ nutrientes de 120 g (175 kcal)', () => {
    montar(OVO, { gramsOverride: { unidade: 60 } });
    preencher(quantidade(), '2');
    expect(texto()).toContain('175 kcal');
  });

  it('ajustar o peso na tela já muda a conta (2 ovos de 60 g ⇒ 175 kcal)', () => {
    montar(OVO);
    preencher(quantidade(), '2');
    expect(texto()).toContain('146 kcal');
    preencher(screen.getByLabelText(/^peso de 1 unidade/i), '60');
    fireEvent.click(screen.getByRole('button', { name: /salvar peso/i }));
    expect(texto()).toContain('175 kcal');
  });
});

describe('PortionPicker: confirmar e cancelar', () => {
  it('arroz 100 g ⇒ onConfirm com 100 g em milésimos', () => {
    const { onConfirm } = montar(ARROZ);
    preencher(quantidade(), '100');
    adicionar();
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'g', gramsMilli: 100_000 });
  });

  it('aceite H16: 2 ovos com a unidade de 60 g ⇒ onConfirm com 2 medidas de 60 g', () => {
    const { onConfirm } = montar(OVO, { gramsOverride: { unidade: 60 } });
    preencher(quantidade(), '2');
    adicionar();
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'measure', measureId: 'unidade', countMilli: 2_000, gramsPerMeasure: 60 });
  });

  it('quantidade vazia ⇒ aviso e nada confirmado', () => {
    const { onConfirm } = montar(ARROZ);
    adicionar();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('quantidade 0 ⇒ aviso e nada confirmado', () => {
    const { onConfirm } = montar(ARROZ);
    preencher(quantidade(), '0');
    adicionar();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('"Cancelar" chama onCancel', () => {
    const { onCancel } = montar(ARROZ);
    fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('mostra o nome do alimento escolhido', () => {
    montar(ARROZ);
    expect(texto()).toContain('Arroz, tipo 1, cozido');
  });
});
