import { describe, expect, it } from 'vitest';
import { buildDaySummary, type DaySummaryInput } from './day-summary';

/** Revisão 3 (Sentinela): remédio já respondido sai de "Faltam"; água sem meta é neutra. */

function entrada(extra: Partial<DaySummaryInput> = {}): DaySummaryInput {
  return {
    date: '2026-12-17',
    water: { totalMl: 2_000, goalMl: 2_000 },
    meals: [],
    medications: { done: 0, planned: 0 },
    training: null,
    ...extra,
  };
}

describe('remédios respondidos (revisão 3)', () => {
  it('1 tomado e 1 respondido como não tomado: "Remédios 1 de 2" e nada em "Faltam"', () => {
    const s = buildDaySummary(entrada({ medications: { done: 1, planned: 2, answered: 2 } }));
    expect(s.items.find((i) => i.target === 'medications')?.label).toBe('Remédios 1 de 2');
    expect(s.pendingLine).toBeUndefined();
  });

  it('nenhum tomado, 1 respondido como não tomado: falta 1', () => {
    const s = buildDaySummary(entrada({ medications: { done: 0, planned: 2, answered: 1 } }));
    expect(s.items.find((i) => i.target === 'medications')?.label).toBe('Remédios 0 de 2');
    expect(s.pendingLine).toBe('Faltam: 1 remédio');
  });

  it('sem `answered`, continua contando pelo `done`', () => {
    expect(buildDaySummary(entrada({ medications: { done: 0, planned: 2 } })).pendingLine).toBe('Faltam: 2 remédios');
  });
});

describe('água sem meta (revisão 3)', () => {
  it('é item neutro: feito quando houve algum registro', () => {
    const com = buildDaySummary(entrada({ water: { totalMl: 250 } })).items.find((i) => i.target === 'water');
    const sem = buildDaySummary(entrada({ water: { totalMl: 0 } })).items.find((i) => i.target === 'water');
    expect(com).toEqual({ target: 'water', label: 'Água 250 ml', done: true });
    expect(sem?.done).toBe(false);
  });
});
