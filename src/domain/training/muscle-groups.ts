import type { ExerciseDefinition } from './types';

/**
 * Grupamentos usados no assistente de treino (H18) e no catálogo ampliado (H19).
 * Lista fechada: o filtro e o "Sugerir" dependem dela.
 */
export type MuscleGroup =
  | 'peito'
  | 'costas'
  | 'ombros'
  | 'biceps'
  | 'triceps'
  | 'quadriceps'
  | 'posteriores'
  | 'gluteos'
  | 'panturrilha'
  | 'abdomen';

export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'peito',
  'costas',
  'ombros',
  'biceps',
  'triceps',
  'quadriceps',
  'posteriores',
  'gluteos',
  'panturrilha',
  'abdomen',
];

export const MUSCLE_GROUP_LABELS: Readonly<Record<MuscleGroup, string>> = {
  peito: 'Peito',
  costas: 'Costas',
  ombros: 'Ombros',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  quadriceps: 'Quadríceps',
  posteriores: 'Posteriores',
  gluteos: 'Glúteos',
  panturrilha: 'Panturrilha',
  abdomen: 'Abdômen',
};

/** Atalho "Superiores" (H18). Abdômen fica de fora: é um grupo à parte. */
export const UPPER_BODY: readonly MuscleGroup[] = ['peito', 'costas', 'ombros', 'biceps', 'triceps'];
/** Atalho "Inferiores" (H18). */
export const LOWER_BODY: readonly MuscleGroup[] = ['quadriceps', 'posteriores', 'gluteos', 'panturrilha'];

/** Tipos de equipamento do filtro (H19). */
export type EquipmentKind = 'free_weight' | 'machine' | 'cable' | 'bodyweight' | 'band';

export const EQUIPMENT_LABELS: Readonly<Record<EquipmentKind, string>> = {
  free_weight: 'Peso livre',
  machine: 'Máquina',
  cable: 'Cabo',
  bodyweight: 'Peso do corpo',
  band: 'Elástico',
};

/**
 * Grupamento do exercício: `muscleGroup` quando existe; senão mapeia o texto
 * livre `primaryGroup` dos registros antigos ('pernas' → quadríceps,
 * 'posterior de coxa' → posteriores, 'glúteos', 'abdômen'…). Sem mapa ⇒ `undefined`
 * (o exercício aparece só em "Todos").
 */
export function muscleGroupOf(_exercise: Pick<ExerciseDefinition, 'muscleGroup' | 'primaryGroup'>): MuscleGroup | undefined {
  // SCAFFOLD: substituir em T-309
  throw new Error('não implementado');
}

/** Tipo de equipamento: `equipmentKind` ou inferido do texto livre `equipment` dos antigos. */
export function equipmentKindOf(_exercise: Pick<ExerciseDefinition, 'equipmentKind' | 'equipment'>): EquipmentKind {
  // SCAFFOLD: substituir em T-309
  throw new Error('não implementado');
}
