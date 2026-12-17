// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanExercise, TrainingDay } from '../../domain/training/types';
import { CarryoverPanel } from './carryover-panel';

/**
 * T-314 (H20): "Você não fez: X, Y. Quer passar para outro treino deste ciclo?"
 * Contrato de UI assumido:
 * - Uma região (`region`, não `dialog`) cujo nome começa por "Você não fez" e cita os
 *   exercícios ("Você não fez: Rosca direta, Tríceps na polia").
 * - A pergunta "Quer passar para outro treino deste ciclo?".
 * - Um <select> por exercício, com o nome do exercício no rótulo, e as opções
 *   "Não passar" (padrão) e os treinos de destino pelo rótulo ("Treino B").
 *   Um treino que já tem o mesmo exercício não é oferecido para ele (sugestão da
 *   Sentinela: as séries contariam duas vezes).
 * - Botão "Salvar" chama `onSave` só com as escolhas que passam o exercício
 *   ("Não passar" fica de fora; tudo "Não passar" ⇒ `onSave([])`).
 * - Sem destino (último treino do ciclo): a região ainda cita os faltantes, sem <select>.
 */

afterEach(() => {
  cleanup();
});

function px(exerciseId: string): PlanExercise {
  return { exerciseId, plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 };
}

const ROSCA = { exercise: px('rosca'), name: 'Rosca direta' };
const TRICEPS = { exercise: px('triceps'), name: 'Tríceps na polia' };
const B: TrainingDay = { id: 'dia-b', label: 'Treino B', exercises: [px('agachamento')] };
const C: TrainingDay = { id: 'dia-c', label: 'Treino C', exercises: [px('remada'), px('triceps')] };

function montar(
  missing: ReadonlyArray<{ exercise: PlanExercise; name: string }> = [ROSCA, TRICEPS],
  targets: readonly TrainingDay[] = [B, C],
) {
  const onSave = vi.fn<(c: ReadonlyArray<{ exercise: PlanExercise; toDayId: string }>) => void>();
  render(<CarryoverPanel missing={missing} targets={targets} onSave={onSave} />);
  return onSave;
}

function regiao(): HTMLElement {
  return screen.getByRole('region', { name: /^você não fez/i });
}

function destino(nome: string): HTMLSelectElement {
  return within(regiao()).getByRole('combobox', { name: new RegExp(nome, 'i') }) as HTMLSelectElement;
}

function opcoes(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((o) => o.textContent?.trim() ?? '');
}

function escolher(select: HTMLSelectElement, texto: string): void {
  const opcao = Array.from(select.options).find((o) => o.textContent?.includes(texto));
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  select.value = opcao.value;
  fireEvent.input(select);
  fireEvent.change(select);
}

function salvar(): void {
  fireEvent.click(within(regiao()).getByRole('button', { name: /salvar/i }));
}

describe('CarryoverPanel: a pergunta', () => {
  it('é uma região "Você não fez: …", não um diálogo', () => {
    montar();
    expect(regiao()).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cita os exercícios que ficaram faltando', () => {
    montar();
    expect(regiao().textContent).toMatch(/você não fez:\s*rosca direta, tríceps na polia/i);
  });

  it('pergunta "Quer passar para outro treino deste ciclo?"', () => {
    montar();
    expect(within(regiao()).getByText(/quer passar para outro treino deste ciclo\?/i)).toBeTruthy();
  });
});

describe('CarryoverPanel: destinos', () => {
  it('um <select> por exercício faltante', () => {
    montar();
    expect(within(regiao()).getAllByRole('combobox')).toHaveLength(2);
  });

  it('as opções são "Não passar" e os treinos seguintes do ciclo', () => {
    montar();
    expect(opcoes(destino('rosca direta'))).toEqual(['Não passar', 'Treino B', 'Treino C']);
  });

  it('"Não passar" é o padrão', () => {
    montar();
    const s = destino('rosca direta');
    expect(s.options[s.selectedIndex]?.textContent?.trim()).toBe('Não passar');
  });

  it('um treino que já tem o exercício não é oferecido para ele', () => {
    montar();
    expect(opcoes(destino('tríceps na polia'))).toEqual(['Não passar', 'Treino B']);
  });

  it('sem destino (último treino do ciclo), nenhum <select>', () => {
    montar([ROSCA], []);
    expect(regiao().textContent).toContain('Rosca direta');
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
  });
});

describe('CarryoverPanel: salvar', () => {
  it('passa cada exercício para o treino escolhido', () => {
    const onSave = montar();
    escolher(destino('rosca direta'), 'Treino C');
    escolher(destino('tríceps na polia'), 'Treino B');
    salvar();
    expect(onSave).toHaveBeenCalledWith([
      { exercise: ROSCA.exercise, toDayId: 'dia-c' },
      { exercise: TRICEPS.exercise, toDayId: 'dia-b' },
    ]);
  });

  it('"Não passar" fica de fora', () => {
    const onSave = montar();
    escolher(destino('rosca direta'), 'Treino C');
    salvar();
    expect(onSave).toHaveBeenCalledWith([{ exercise: ROSCA.exercise, toDayId: 'dia-c' }]);
  });

  it('tudo "Não passar" ⇒ onSave([])', () => {
    const onSave = montar();
    salvar();
    expect(onSave).toHaveBeenCalledWith([]);
  });

  it('salva uma vez por toque', () => {
    const onSave = montar();
    salvar();
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
