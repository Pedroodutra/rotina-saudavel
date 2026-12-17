// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RotinaDB } from '../../data/db';
import { FoodCatalogRepository } from '../../data/repositories/food-catalog-repo';
import type { CatalogFood } from '../../domain/food-catalog';
import { PortionPicker } from './portion-picker';

/**
 * Revisão 4: o leitor de tela não ouve cada dígito nem os quatro valores.
 * Só a linha de energia é anunciada (aria-live polite, aria-atomic), ~600 ms
 * depois da última tecla; os totais visíveis mudam na hora.
 */

let arroz: CatalogFood;

beforeAll(async () => {
  const db = new RotinaDB(`teste-porcao-r4-${crypto.randomUUID()}`);
  const catalogo = await new FoodCatalogRepository(db).catalog();
  await db.delete();
  const f = catalogo.find((x) => x.ref === 'taco:3');
  if (!f) throw new Error('sem arroz no catálogo');
  arroz = f;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function montar(): void {
  render(<PortionPicker food={arroz} onConfirm={vi.fn()} onSaveMeasureGrams={vi.fn()} onCancel={vi.fn()} />);
}

function digitar(valor: string): void {
  const campo = screen.getByLabelText(/^quantidade em gramas/i) as HTMLInputElement;
  campo.value = valor;
  fireEvent.input(campo);
}

function regioesVivas(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-live]')).filter((el) => el.getAttribute('aria-live') !== 'off');
}

/** A região que anuncia a porção (a do "Salvar peso" só aparece com medida caseira). */
function anuncio(): HTMLElement {
  const [regiao, ...resto] = regioesVivas();
  expect(resto, 'uma só região viva para a porção').toHaveLength(0);
  if (!regiao) throw new Error('sem região aria-live');
  return regiao;
}

describe('PortionPicker: anúncio da energia', () => {
  it('a região viva é atômica e não envolve os macros', () => {
    montar();
    const regiao = anuncio();
    expect(regiao.getAttribute('aria-live')).toBe('polite');
    expect(regiao.getAttribute('aria-atomic')).toBe('true');
    expect(regiao.textContent ?? '').not.toMatch(/prote[ií]na|carboidrato|gordura/i);
  });

  it('anuncia só a linha de energia, ~600 ms depois da última tecla', () => {
    vi.useFakeTimers();
    montar();
    digitar('1');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    digitar('10');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    digitar('100');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(anuncio().textContent ?? '').not.toMatch(/kcal/);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect((anuncio().textContent ?? '').replace(/\s+/g, ' ').trim()).toBe('Energia: 128 kcal');
  });

  it('os totais visíveis mudam na hora', () => {
    vi.useFakeTimers();
    montar();
    digitar('100');
    expect(document.body.textContent).toContain('128 kcal');
    expect(document.body.textContent).toMatch(/Proteína/);
  });
});
