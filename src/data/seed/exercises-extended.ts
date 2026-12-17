import type { ExerciseDefinition } from '../../domain/training/types';

/**
 * Catálogo ampliado (H19): ~108 exercícios ORIGINAIS além dos 12 de
 * `INITIAL_EXERCISES` (total ~120), com `muscleGroup` e `equipmentKind`.
 * Ids estáveis `cat-…`, nunca reaproveitados; entram por
 * `TrainingRepository.ensureFullCatalog` (mesmo mecanismo do `ensureCatalog`).
 * Fica num arquivo à parte porque testes antigos fixam o tamanho de `INITIAL_EXERCISES`.
 */
// SCAFFOLD: substituir em T-309
export const EXTENDED_EXERCISES: readonly ExerciseDefinition[] = [];
