// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrainingDay } from '../../domain/training/types';
import { CarryoverPanel } from './carryover-panel';

/** Revisão 4: ao aparecer, o painel "Você não fez…" leva o foco para o próprio título. */

afterEach(() => cleanup());

const ROSCA = { exercise: { exerciseId: 'rosca', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }, name: 'Rosca' };
const C: TrainingDay = { id: 'dia-c', label: 'C', exercises: [] };

describe('CarryoverPanel: foco', () => {
  it.each([
    ['com destinos', [C]],
    ['sem destinos', []],
  ] as const)('%s, o título recebe o foco ao montar', (_caso, targets) => {
    render(<CarryoverPanel missing={[ROSCA]} targets={targets} onSave={vi.fn()} />);
    const titulo = screen.getByRole('heading', { name: /você não fez: rosca/i });
    expect(titulo.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(titulo);
  });
});
