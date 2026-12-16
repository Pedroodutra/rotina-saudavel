import type { IsoUtc, ValidationResult } from '../types';
import type { PlanExercise, ProgressionSuggestion, RestTimer, SetLog, TrackingMode } from './types';

/** Valida campos conforme `tracking_mode` (ex.: `duration_seconds` exige duração e proíbe carga/reps). */
export function validateSetLog(_set: SetLog): ValidationResult {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/** Últimos valores registrados do exercício, para pré-preencher (a pessoa confirma ou altera). */
export function suggestLastValues(
  _history: readonly SetLog[],
  _exerciseId: string,
): Pick<SetLog, 'loadGrams' | 'reps' | 'durationSeconds'> | null {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/** Séries de trabalho (aquecimento não conta no volume). */
export function workingSetCount(_sets: readonly SetLog[]): number {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/**
 * Dupla progressão: se todas as séries válidas atingirem `repMax`, sugere o
 * menor incremento. Só `weight_reps`. Nunca aplica sozinha — retorna sugestão ou null.
 */
export function suggestProgression(
  _planExercise: PlanExercise,
  _trackingMode: TrackingMode,
  _lastSessionSets: readonly SetLog[],
  _loadIncrementGrams: number | undefined,
): ProgressionSuggestion | null {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/** Cria o timer com instantes absolutos. */
export function startRestTimer(_nowUtc: IsoUtc, _durationSeconds: number): RestTimer {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}

/** Segundos restantes = max(0, ends_at − agora). Depois do fim: 0, sem tempo extra. */
export function restRemainingSeconds(_timer: RestTimer, _nowUtc: IsoUtc): number {
  // SCAFFOLD: substituir em T-004
  throw new Error('não implementado');
}
