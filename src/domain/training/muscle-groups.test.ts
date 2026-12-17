import { describe, expect, it } from 'vitest';
import { LOWER_BODY, MUSCLE_GROUPS, UPPER_BODY, equipmentKindOf, muscleGroupOf, type MuscleGroup } from './muscle-groups';

/**
 * T-309 (H19, D3-6): classificação dos exercícios antigos (texto livre) nos
 * grupos e equipamentos do corte 3, sem reescrever nenhum registro gravado.
 */

function grupo(primaryGroup: string, muscleGroup?: MuscleGroup): MuscleGroup | undefined {
  return muscleGroupOf(muscleGroup === undefined ? { primaryGroup } : { primaryGroup, muscleGroup });
}

describe('atalhos Superiores e Inferiores', () => {
  it('Superiores = peito, costas, ombros, bíceps e tríceps; Inferiores = quadríceps, posteriores, glúteos e panturrilha', () => {
    expect(UPPER_BODY).toEqual(['peito', 'costas', 'ombros', 'biceps', 'triceps']);
    expect(LOWER_BODY).toEqual(['quadriceps', 'posteriores', 'gluteos', 'panturrilha']);
  });

  it('abdômen fica fora dos dois atalhos', () => {
    expect([...UPPER_BODY, ...LOWER_BODY]).not.toContain('abdomen');
    expect(MUSCLE_GROUPS).toContain('abdomen');
  });
});

describe('muscleGroupOf', () => {
  it('muscleGroup declarado vence o texto livre', () => {
    expect(grupo('pernas', 'gluteos')).toBe('gluteos');
  });

  it.each([
    ['peito', 'peito'],
    ['costas', 'costas'],
    ['ombros', 'ombros'],
    ['bíceps', 'biceps'],
    ['tríceps', 'triceps'],
    ['pernas', 'quadriceps'],
    ['quadríceps', 'quadriceps'],
    ['posterior de coxa', 'posteriores'],
    ['glúteos', 'gluteos'],
    ['panturrilha', 'panturrilha'],
    ['abdômen', 'abdomen'],
  ] as const)('"%s" ⇒ %s', (texto, esperado) => {
    expect(grupo(texto)).toBe(esperado);
  });

  it('ignora acento, maiúscula e espaços nas pontas ("  Glúteos " e "abdomen")', () => {
    expect(grupo('  Glúteos ')).toBe('gluteos');
    expect(grupo('abdomen')).toBe('abdomen');
    expect(grupo('BICEPS')).toBe('biceps');
  });

  it('texto sem mapa ⇒ undefined (o exercício aparece só em "Todos")', () => {
    expect(grupo('cardio')).toBeUndefined();
    expect(grupo('')).toBeUndefined();
  });

});

describe('equipmentKindOf', () => {
  it('equipmentKind declarado vence o texto livre', () => {
    expect(equipmentKindOf({ equipment: 'halteres', equipmentKind: 'machine' })).toBe('machine');
  });

  it.each([
    ['halteres e banco', 'free_weight'],
    ['halter', 'free_weight'],
    ['halter e banco', 'free_weight'],
    ['barra e anilhas', 'free_weight'],
    ['halteres', 'free_weight'],
    ['nenhum', 'bodyweight'],
    ['parede', 'bodyweight'],
    ['barra fixa', 'bodyweight'],
    ['máquina', 'machine'],
    ['cabo', 'cable'],
    ['polia', 'cable'],
    ['elástico', 'band'],
  ] as const)('"%s" ⇒ %s', (texto, esperado) => {
    expect(equipmentKindOf({ equipment: texto })).toBe(esperado);
  });

  it('ignora acento e maiúscula ("Maquina", "ELASTICO")', () => {
    expect(equipmentKindOf({ equipment: 'Maquina' })).toBe('machine');
    expect(equipmentKindOf({ equipment: 'ELASTICO' })).toBe('band');
  });
});
