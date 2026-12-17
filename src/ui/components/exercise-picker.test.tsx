// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_EXERCISES } from '../../data/seed/exercises';
import { EXTENDED_EXERCISES } from '../../data/seed/exercises-extended';
import { MUSCLE_GROUP_LABELS, MUSCLE_GROUPS, equipmentKindOf, muscleGroupOf, type MuscleGroup } from '../../domain/training/muscle-groups';
import type { ExerciseDefinition } from '../../domain/training/types';
import { ExercisePicker } from './exercise-picker';

/**
 * T-311 (H18 passo 4, H19): lista de exercícios por grupo, com busca e filtro de equipamento.
 * Contrato de UI assumido:
 * - O componente é uma região (`region` ou `group`) com o nome do `label` recebido.
 * - Uma lista (`list`) por grupo, com o nome "Exercícios de <Grupo>" ("Exercícios de
 *   Peito", "Exercícios de Tríceps"), na ordem de MUSCLE_GROUPS. Nunca "Exercícios" puro.
 * - Cada exercício é uma caixa de seleção (`checkbox`) cujo nome começa pelo nome do
 *   exercício; marcada quando o id está em `selectedIds`. Tocar chama `onToggle(exercício)`.
 * - Busca: campo "Buscar exercício" (ignora acento e maiúscula, por pedaço). Filtro:
 *   <select> "Equipamento" com "Todos" e os 5 tipos (EQUIPMENT_LABELS).
 * - Grupo sem resultado some; nada encontrado ⇒ texto "Nenhum exercício encontrado".
 * - Exercícios arquivados não aparecem.
 */

const CATALOGO: readonly ExerciseDefinition[] = [...INITIAL_EXERCISES, ...EXTENDED_EXERCISES];
const ROTULO = 'Exercícios do treino A';

afterEach(() => {
  cleanup();
});

function montar(
  groups: readonly MuscleGroup[],
  extra: { selectedIds?: string[]; onToggle?: (e: ExerciseDefinition) => void; catalog?: readonly ExerciseDefinition[] } = {},
) {
  const onToggle = extra.onToggle ?? vi.fn();
  render(
    <ExercisePicker
      catalog={extra.catalog ?? CATALOGO}
      groups={groups}
      selectedIds={extra.selectedIds ?? []}
      onToggle={onToggle}
      label={ROTULO}
    />,
  );
  return onToggle;
}

function nomesDasListas(): string[] {
  return screen.getAllByRole('list').map((l) => l.getAttribute('aria-label') ?? l.textContent ?? '');
}

function lista(grupo: MuscleGroup): HTMLElement {
  return screen.getByRole('list', { name: `Exercícios de ${MUSCLE_GROUP_LABELS[grupo]}` });
}

function caixa(nome: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: new RegExp(`^${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') }) as HTMLInputElement;
}

function doGrupo(grupo: MuscleGroup): ExerciseDefinition[] {
  return CATALOGO.filter((e) => muscleGroupOf(e) === grupo);
}

function buscar(texto: string): void {
  const campo = screen.getByLabelText(/buscar exercício/i) as HTMLInputElement;
  campo.value = texto;
  fireEvent.input(campo);
}

function equipamento(rotulo: string): void {
  const select = screen.getByLabelText(/^equipamento$/i) as HTMLSelectElement;
  const opcao = Array.from(select.options).find((o) => o.textContent?.trim() === rotulo);
  if (!opcao) throw new Error(`sem a opção ${rotulo}`);
  select.value = opcao.value;
  fireEvent.change(select);
}

describe('ExercisePicker: só os grupos escolhidos, separados por grupo', () => {
  it('é uma região com o rótulo recebido', () => {
    montar(['peito']);
    expect(screen.queryByRole('region', { name: ROTULO }) ?? screen.getByRole('group', { name: ROTULO })).toBeTruthy();
  });

  it('peito e tríceps ⇒ só as listas "Exercícios de Peito" e "Exercícios de Tríceps"', () => {
    montar(['peito', 'triceps']);
    expect(screen.getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['Exercícios de Peito', 'Exercícios de Tríceps']);
  });

  it('a lista de Peito traz todos os exercícios de peito do catálogo', () => {
    montar(['peito']);
    expect(within(lista('peito')).getAllByRole('checkbox')).toHaveLength(doGrupo('peito').length);
  });

  it('nenhum exercício de outro grupo aparece (peito e tríceps: sem "Barra fixa" nem "Rosca direta")', () => {
    montar(['peito', 'triceps']);
    expect(caixa('Supino reto com barra')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^barra fixa/i })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /^rosca direta/i })).toBeNull();
  });

  it('os 12 exercícios antigos entram pelo grupo inferido (supino reto com halteres em Peito)', () => {
    montar(['peito']);
    expect(within(lista('peito')).getByRole('checkbox', { name: /^supino reto com halteres/i })).toBeTruthy();
  });

  it('a ordem das listas segue a dos grupos, não a da escolha', () => {
    montar(['triceps', 'peito']);
    expect(screen.getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['Exercícios de Peito', 'Exercícios de Tríceps']);
  });

  it('sem grupos escolhidos, mostra todos os grupos', () => {
    montar([]);
    expect(screen.getAllByRole('list')).toHaveLength(MUSCLE_GROUPS.length);
  });

  it('nenhuma lista se chama só "Exercícios" (o nome já existe na tela Treino)', () => {
    montar([]);
    expect(nomesDasListas().every((n) => /^Exercícios de /.test(n))).toBe(true);
  });

  it('exercício arquivado não aparece', () => {
    const arquivado = { ...EXTENDED_EXERCISES.find((e) => e.id === 'cat-voador-maquina'), archivedAt: '2026-12-01T00:00:00.000Z' } as ExerciseDefinition;
    montar(['peito'], { catalog: [...CATALOGO.filter((e) => e.id !== 'cat-voador-maquina'), arquivado] });
    expect(caixa('Supino na máquina')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^voador na máquina/i })).toBeNull();
  });
});

describe('ExercisePicker: busca e filtro de equipamento', () => {
  it('a busca filtra por pedaço do nome ("inclinad")', () => {
    montar(['peito']);
    buscar('inclinad');
    const esperado = doGrupo('peito').filter((e) => /inclinad/i.test(e.name));
    expect(esperado.length).toBeGreaterThan(0);
    expect(within(lista('peito')).getAllByRole('checkbox')).toHaveLength(esperado.length);
    for (const e of esperado) expect(caixa(e.name)).toBeTruthy();
  });

  it('a busca ignora acento e maiúscula ("TRICEPS FRANCES" acha "Tríceps francês com halter")', () => {
    montar(['triceps']);
    buscar('TRICEPS FRANCES');
    expect(caixa('Tríceps francês com halter')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^tríceps testa/i })).toBeNull();
  });

  it('grupo sem resultado na busca some', () => {
    montar(['peito', 'triceps']);
    buscar('voador');
    expect(screen.getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['Exercícios de Peito']);
  });

  it('nada encontrado ⇒ "Nenhum exercício encontrado"', () => {
    montar(['peito']);
    buscar('zzzz');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByText(/nenhum exercício encontrado/i)).toBeTruthy();
  });

  it('o filtro oferece "Todos" e os 5 equipamentos', () => {
    montar(['peito']);
    const select = screen.getByLabelText(/^equipamento$/i) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent?.trim())).toEqual(['Todos', 'Peso livre', 'Máquina', 'Cabo', 'Peso do corpo', 'Elástico']);
  });

  it('filtro "Máquina" ⇒ só os exercícios de máquina do grupo', () => {
    montar(['peito']);
    equipamento('Máquina');
    const esperado = doGrupo('peito').filter((e) => equipmentKindOf(e) === 'machine');
    expect(within(lista('peito')).getAllByRole('checkbox')).toHaveLength(esperado.length);
    for (const e of esperado) expect(caixa(e.name)).toBeTruthy();
  });

  it('busca e filtro juntos: "supino" + "Peso livre"', () => {
    montar(['peito']);
    buscar('supino');
    equipamento('Peso livre');
    const esperado = doGrupo('peito').filter((e) => equipmentKindOf(e) === 'free_weight' && /supino/i.test(e.name));
    expect(within(lista('peito')).getAllByRole('checkbox')).toHaveLength(esperado.length);
    expect(screen.queryByRole('checkbox', { name: /^supino na máquina/i })).toBeNull();
  });

  it('voltar para "Todos" mostra o grupo inteiro de novo', () => {
    montar(['peito']);
    equipamento('Cabo');
    equipamento('Todos');
    expect(within(lista('peito')).getAllByRole('checkbox')).toHaveLength(doGrupo('peito').length);
  });
});

describe('ExercisePicker: incluir', () => {
  it('tocar num exercício chama onToggle com ele', () => {
    const onToggle = montar(['peito']);
    fireEvent.click(caixa('Supino reto com barra'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-supino-reto-barra' }));
  });

  it('exercício em selectedIds aparece marcado', () => {
    montar(['peito'], { selectedIds: ['cat-supino-reto-barra'] });
    expect(caixa('Supino reto com barra').checked).toBe(true);
    expect(caixa('Voador na máquina').checked).toBe(false);
  });

  it('tocar num marcado também chama onToggle (para tirar)', () => {
    const onToggle = montar(['peito'], { selectedIds: ['cat-supino-reto-barra'] });
    fireEvent.click(caixa('Supino reto com barra'));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-supino-reto-barra' }));
  });

  it('o selecionado continua marcado depois de filtrar e limpar a busca', () => {
    montar(['peito'], { selectedIds: ['cat-supino-reto-barra'] });
    buscar('voador');
    buscar('');
    expect(caixa('Supino reto com barra').checked).toBe(true);
  });
});
