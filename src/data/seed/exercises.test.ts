import { describe, expect, it } from 'vitest';
import type { TrackingMode } from '../../domain/training/types';
import { INITIAL_EXERCISES } from './exercises';

const MODOS: TrackingMode[] = ['weight_reps', 'bodyweight_reps', 'duration_seconds'];
const INSTRUCAO_MAX = 200;

describe('INITIAL_EXERCISES — catálogo inicial pequeno e original', () => {
  it('tem cerca de 12 exercícios (entre 10 e 14)', () => {
    expect(INITIAL_EXERCISES.length).toBeGreaterThanOrEqual(10);
    expect(INITIAL_EXERCISES.length).toBeLessThanOrEqual(14);
  });

  it('cobre os três tracking_mode', () => {
    const modos = new Set(INITIAL_EXERCISES.map((e) => e.trackingMode));
    for (const modo of MODOS) expect(modos.has(modo)).toBe(true);
  });

  it('os ids são únicos', () => {
    const ids = INITIAL_EXERCISES.map((e) => e.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('os nomes são únicos, sem diferenciar maiúsculas nem espaços nas pontas', () => {
    const nomes = INITIAL_EXERCISES.map((e) => e.name.trim().toLocaleLowerCase('pt-BR'));
    expect(nomes.length).toBeGreaterThan(0);
    expect(new Set(nomes).size).toBe(nomes.length);
  });

  it('todo exercício tem nome, grupo principal e equipamento preenchidos', () => {
    expect(INITIAL_EXERCISES.length).toBeGreaterThan(0);
    for (const e of INITIAL_EXERCISES) {
      expect(e.name.trim()).not.toBe('');
      expect(e.primaryGroup.trim()).not.toBe('');
      expect(e.equipment.trim()).not.toBe('');
    }
  });

  it(`toda instrução é curta (1 a ${INSTRUCAO_MAX} caracteres)`, () => {
    expect(INITIAL_EXERCISES.length).toBeGreaterThan(0);
    for (const e of INITIAL_EXERCISES) {
      expect(e.instructions.trim().length).toBeGreaterThan(0);
      expect(e.instructions.length).toBeLessThanOrEqual(INSTRUCAO_MAX);
    }
  });

  it('todos vêm marcados como do catálogo (builtIn) e não arquivados', () => {
    expect(INITIAL_EXERCISES.length).toBeGreaterThan(0);
    for (const e of INITIAL_EXERCISES) {
      expect(e.builtIn).toBe(true);
      expect(e.archivedAt).toBeUndefined();
    }
  });

  it('exercícios weight_reps têm incremento de carga inteiro e positivo em gramas', () => {
    const comCarga = INITIAL_EXERCISES.filter((e) => e.trackingMode === 'weight_reps');
    expect(comCarga.length).toBeGreaterThan(0);
    for (const e of comCarga) {
      expect(Number.isInteger(e.loadIncrementGrams)).toBe(true);
      expect(e.loadIncrementGrams).toBeGreaterThan(0);
    }
  });

  it('exercícios que não são weight_reps não definem incremento de carga', () => {
    const semCarga = INITIAL_EXERCISES.filter((e) => e.trackingMode !== 'weight_reps');
    expect(semCarga.length).toBeGreaterThan(0);
    for (const e of semCarga) expect(e.loadIncrementGrams).toBeUndefined();
  });
});
