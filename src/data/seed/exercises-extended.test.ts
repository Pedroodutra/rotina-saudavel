import { describe, expect, it } from 'vitest';
import type { TrackingMode } from '../../domain/training/types';
import {
  EQUIPMENT_LABELS,
  MUSCLE_GROUPS,
  equipmentKindOf,
  muscleGroupOf,
  type EquipmentKind,
  type MuscleGroup,
} from '../../domain/training/muscle-groups';
import { EXTENDED_EXERCISES } from './exercises-extended';
import { INITIAL_EXERCISES } from './exercises';

/**
 * T-309 (H19, D3-6): catálogo de exercícios ampliado. Cerca de 108 exercícios
 * novos e originais (total ~120 com os 12 iniciais), cobrindo os 10 grupos e os
 * 5 equipamentos, com nome, instrução curta, grupo, equipamento, tipo de
 * registro, incremento de carga e segundos por repetição.
 */

const INSTRUCAO_MAX = 200;
const MODOS: TrackingMode[] = ['weight_reps', 'bodyweight_reps', 'duration_seconds'];
const EQUIPAMENTOS = Object.keys(EQUIPMENT_LABELS) as EquipmentKind[];
const TODOS = [...INITIAL_EXERCISES, ...EXTENDED_EXERCISES];

function chaveNome(nome: string): string {
  return nome.trim().toLocaleLowerCase('pt-BR');
}

describe('EXTENDED_EXERCISES: tamanho', () => {
  it('tem cerca de 108 exercícios novos (entre 100 e 116)', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThanOrEqual(100);
    expect(EXTENDED_EXERCISES.length).toBeLessThanOrEqual(116);
  });

  it('junto com os 12 iniciais, o catálogo fica com cerca de 120 (entre 112 e 128)', () => {
    expect(TODOS.length).toBeGreaterThanOrEqual(112);
    expect(TODOS.length).toBeLessThanOrEqual(128);
  });
});

describe('EXTENDED_EXERCISES: ids e nomes', () => {
  it('os ids são únicos', () => {
    const ids = EXTENDED_EXERCISES.map((e) => e.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('nenhum id repete um dos 12 iniciais', () => {
    const iniciais = new Set(INITIAL_EXERCISES.map((e) => e.id));
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) expect(iniciais.has(e.id), e.id).toBe(false);
  });

  it('os ids são estáveis no formato "cat-…"', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) expect(e.id).toMatch(/^cat-[a-z0-9-]+$/);
  });

  it('os nomes são únicos, sem diferenciar maiúsculas nem espaços nas pontas', () => {
    const nomes = EXTENDED_EXERCISES.map((e) => chaveNome(e.name));
    expect(nomes.length).toBeGreaterThan(0);
    expect(new Set(nomes).size).toBe(nomes.length);
  });

  it('nenhum nome repete um dos 12 iniciais', () => {
    const iniciais = new Set(INITIAL_EXERCISES.map((e) => chaveNome(e.name)));
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) expect(iniciais.has(chaveNome(e.name)), e.name).toBe(false);
  });
});

describe('EXTENDED_EXERCISES: campos de cada exercício', () => {
  it('todo exercício tem nome, grupo principal e equipamento em texto preenchidos', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) {
      expect(e.name.trim(), e.id).not.toBe('');
      expect(e.primaryGroup.trim(), e.id).not.toBe('');
      expect(e.equipment.trim(), e.id).not.toBe('');
    }
  });

  it(`toda instrução tem de 1 a ${INSTRUCAO_MAX} caracteres`, () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) {
      expect(e.instructions.trim().length, e.id).toBeGreaterThan(0);
      expect(e.instructions.length, e.id).toBeLessThanOrEqual(INSTRUCAO_MAX);
    }
  });

  it('todo exercício tem muscleGroup da lista fechada', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) expect(MUSCLE_GROUPS, e.id).toContain(e.muscleGroup);
  });

  it('todo exercício tem equipmentKind da lista fechada', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) expect(EQUIPAMENTOS, e.id).toContain(e.equipmentKind);
  });

  it('muscleGroupOf e equipmentKindOf devolvem os campos declarados', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) {
      expect(muscleGroupOf(e), e.id).toBe(e.muscleGroup);
      expect(equipmentKindOf(e), e.id).toBe(e.equipmentKind);
    }
  });

  it('todos vêm marcados como do catálogo (builtIn) e não arquivados', () => {
    expect(EXTENDED_EXERCISES.length).toBeGreaterThan(0);
    for (const e of EXTENDED_EXERCISES) {
      expect(e.builtIn, e.id).toBe(true);
      expect(e.archivedAt, e.id).toBeUndefined();
    }
  });

  it('cobre os três tipos de registro (carga × reps, reps, tempo)', () => {
    const modos = new Set(EXTENDED_EXERCISES.map((e) => e.trackingMode));
    for (const m of MODOS) expect(modos.has(m), m).toBe(true);
  });

  it('exercícios weight_reps têm incremento de carga inteiro e positivo em gramas', () => {
    const comCarga = EXTENDED_EXERCISES.filter((e) => e.trackingMode === 'weight_reps');
    expect(comCarga.length).toBeGreaterThan(0);
    for (const e of comCarga) {
      expect(Number.isInteger(e.loadIncrementGrams), e.id).toBe(true);
      expect(e.loadIncrementGrams, e.id).toBeGreaterThan(0);
    }
  });

  it('exercícios que não são weight_reps não definem incremento de carga', () => {
    const semCarga = EXTENDED_EXERCISES.filter((e) => e.trackingMode !== 'weight_reps');
    expect(semCarga.length).toBeGreaterThan(0);
    for (const e of semCarga) expect(e.loadIncrementGrams, e.id).toBeUndefined();
  });

  it('exercícios por repetição têm segundos por repetição entre 1 e 10', () => {
    const porRep = EXTENDED_EXERCISES.filter((e) => e.trackingMode !== 'duration_seconds');
    expect(porRep.length).toBeGreaterThan(0);
    for (const e of porRep) {
      expect(e.secondsPerRep, e.id).toBeGreaterThanOrEqual(1);
      expect(e.secondsPerRep, e.id).toBeLessThanOrEqual(10);
    }
  });
});

describe('catálogo completo (12 iniciais + ampliado): cobertura', () => {
  function porGrupo(): Map<MuscleGroup, typeof TODOS> {
    const mapa = new Map<MuscleGroup, typeof TODOS>();
    for (const e of TODOS) {
      const g = muscleGroupOf(e);
      if (g === undefined) continue;
      mapa.set(g, [...(mapa.get(g) ?? []), e]);
    }
    return mapa;
  }

  it('o ampliado sozinho cobre os 10 grupos', () => {
    const grupos = new Set(EXTENDED_EXERCISES.map((e) => e.muscleGroup));
    for (const g of MUSCLE_GROUPS) expect(grupos.has(g), g).toBe(true);
  });

  it('o ampliado sozinho cobre os 5 equipamentos', () => {
    const tipos = new Set(EXTENDED_EXERCISES.map((e) => e.equipmentKind));
    for (const k of EQUIPAMENTOS) expect(tipos.has(k), k).toBe(true);
  });

  it('cada grupo tem pelo menos 5 exercícios no catálogo completo', () => {
    const mapa = porGrupo();
    for (const g of MUSCLE_GROUPS) expect(mapa.get(g)?.length ?? 0, g).toBeGreaterThanOrEqual(5);
  });

  it('cada grupo tem pelo menos 2 tipos de equipamento (o "Sugerir" prefere variar)', () => {
    const mapa = porGrupo();
    for (const g of MUSCLE_GROUPS) {
      const tipos = new Set((mapa.get(g) ?? []).map((e) => equipmentKindOf(e)));
      expect(tipos.size, g).toBeGreaterThanOrEqual(2);
    }
  });

  it('superiores e inferiores têm muitas opções (ao menos 40 e 30)', () => {
    const superiores = TODOS.filter((e) => ['peito', 'costas', 'ombros', 'biceps', 'triceps'].includes(muscleGroupOf(e) ?? ''));
    const inferiores = TODOS.filter((e) => ['quadriceps', 'posteriores', 'gluteos', 'panturrilha'].includes(muscleGroupOf(e) ?? ''));
    expect(superiores.length).toBeGreaterThanOrEqual(40);
    expect(inferiores.length).toBeGreaterThanOrEqual(30);
  });
});

describe('os 12 iniciais classificados pelo texto livre (sem reescrever o registro)', () => {
  it('nenhum dos 12 iniciais fica sem grupo', () => {
    for (const e of INITIAL_EXERCISES) expect(muscleGroupOf(e), e.id).toBeDefined();
  });

  it('o agachamento e o afundo iniciais ("pernas") contam como quadríceps', () => {
    const porId = new Map(INITIAL_EXERCISES.map((e) => [e.id, e]));
    for (const id of ['cat-agachamento-goblet', 'cat-afundo-alternado']) {
      const e = porId.get(id);
      if (!e) throw new Error(`${id} ausente`);
      expect(muscleGroupOf(e), id).toBe('quadriceps');
    }
  });

  it('o terra romeno inicial ("posterior de coxa") conta como posteriores', () => {
    const e = INITIAL_EXERCISES.find((x) => x.id === 'cat-levantamento-terra-romeno');
    if (!e) throw new Error('terra romeno ausente');
    expect(muscleGroupOf(e)).toBe('posteriores');
  });

  it('os de halter/barra contam como peso livre e os sem equipamento como peso do corpo', () => {
    for (const e of INITIAL_EXERCISES) {
      const esperado = e.trackingMode === 'weight_reps' ? 'free_weight' : 'bodyweight';
      expect(equipmentKindOf(e), e.id).toBe(esperado);
    }
  });
});
