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

/** Minúsculas, sem acento e sem espaços nas pontas ("  Glúteos " → "gluteos"). */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Texto livre `primaryGroup` (já sem acento) → grupamento. */
const LEGACY_GROUPS: Readonly<Record<string, MuscleGroup>> = {
  peito: 'peito',
  peitoral: 'peito',
  costas: 'costas',
  dorsal: 'costas',
  ombro: 'ombros',
  ombros: 'ombros',
  biceps: 'biceps',
  triceps: 'triceps',
  pernas: 'quadriceps',
  perna: 'quadriceps',
  quadriceps: 'quadriceps',
  'posterior de coxa': 'posteriores',
  posterior: 'posteriores',
  posteriores: 'posteriores',
  gluteo: 'gluteos',
  gluteos: 'gluteos',
  panturrilha: 'panturrilha',
  panturrilhas: 'panturrilha',
  abdomen: 'abdomen',
  abdominal: 'abdomen',
};

/**
 * Texto livre `equipment` (já sem acento) → tipo. A primeira regra que casa vence,
 * por isso "barra fixa" (peso do corpo) vem antes de "barra" (peso livre).
 */
const LEGACY_EQUIPMENT: ReadonlyArray<readonly [RegExp, EquipmentKind]> = [
  [/elastic|faixa/, 'band'],
  [/cabo|polia|crossover/, 'cable'],
  [/maquina|aparelho|smith|leg press/, 'machine'],
  [/barra fixa|paralela/, 'bodyweight'],
  [/halter|barra|anilha|kettlebell/, 'free_weight'],
];

/**
 * Grupamento do exercício: `muscleGroup` quando existe; senão mapeia o texto
 * livre `primaryGroup` dos registros antigos ('pernas' → quadríceps,
 * 'posterior de coxa' → posteriores, 'glúteos', 'abdômen'…). Sem mapa ⇒ `undefined`
 * (o exercício aparece só em "Todos").
 */
export function muscleGroupOf(exercise: Pick<ExerciseDefinition, 'muscleGroup' | 'primaryGroup'>): MuscleGroup | undefined {
  if (exercise.muscleGroup !== undefined) return exercise.muscleGroup;
  const key = plain(exercise.primaryGroup);
  return Object.hasOwn(LEGACY_GROUPS, key) ? LEGACY_GROUPS[key] : undefined;
}

/**
 * Tipo de equipamento: `equipmentKind` ou inferido do texto livre `equipment` dos antigos.
 * Texto sem equipamento conhecido ("nenhum", "parede", "colchonete") ⇒ peso do corpo.
 */
export function equipmentKindOf(exercise: Pick<ExerciseDefinition, 'equipmentKind' | 'equipment'>): EquipmentKind {
  if (exercise.equipmentKind !== undefined) return exercise.equipmentKind;
  const text = plain(exercise.equipment);
  return LEGACY_EQUIPMENT.find(([pattern]) => pattern.test(text))?.[1] ?? 'bodyweight';
}
