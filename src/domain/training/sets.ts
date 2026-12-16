import type { IsoUtc, ValidationResult } from '../types';
import type { PlanExercise, ProgressionSuggestion, RestTimer, SetLog, TrackingMode } from './types';

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/** Valida campos conforme `tracking_mode` (ex.: `duration_seconds` exige duração e proíbe carga/reps). */
export function validateSetLog(set: SetLog): ValidationResult {
  const errors: string[] = [];
  const { loadGrams, reps, durationSeconds, rir } = set;

  switch (set.trackingModeSnapshot) {
    case 'weight_reps':
      if (loadGrams === undefined) errors.push('Informe a carga.');
      if (reps === undefined) errors.push('Informe as repetições.');
      if (durationSeconds !== undefined) errors.push('Este exercício não registra duração.');
      break;
    case 'bodyweight_reps':
      if (reps === undefined) errors.push('Informe as repetições.');
      if (durationSeconds !== undefined) errors.push('Este exercício não registra duração.');
      break;
    case 'duration_seconds':
      if (durationSeconds === undefined) errors.push('Informe a duração.');
      else if (!(durationSeconds > 0)) errors.push('A duração deve ser maior que zero.');
      if (loadGrams !== undefined) errors.push('Este exercício não registra carga.');
      if (reps !== undefined) errors.push('Este exercício não registra repetições.');
      break;
  }

  if (loadGrams !== undefined && !(loadGrams >= 0)) errors.push('A carga não pode ser negativa.');
  if (reps !== undefined && !isNonNegativeInteger(reps)) {
    errors.push('As repetições devem ser um número inteiro não negativo.');
  }
  if (rir !== undefined && !isNonNegativeInteger(rir)) errors.push('O RIR deve ser um número inteiro não negativo.');

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Últimos valores registrados do exercício, para pré-preencher (a pessoa confirma ou altera). */
export function suggestLastValues(
  history: readonly SetLog[],
  exerciseId: string,
): Pick<SetLog, 'loadGrams' | 'reps' | 'durationSeconds'> | null {
  let latest: SetLog | null = null;
  for (const set of history) {
    if (set.exerciseId !== exerciseId || set.isWarmup) continue;
    if (!latest || Date.parse(set.loggedAtUtc) > Date.parse(latest.loggedAtUtc)) latest = set;
  }
  if (!latest) return null;

  const suggestion: Pick<SetLog, 'loadGrams' | 'reps' | 'durationSeconds'> = {};
  if (latest.loadGrams !== undefined) suggestion.loadGrams = latest.loadGrams;
  if (latest.reps !== undefined) suggestion.reps = latest.reps;
  if (latest.durationSeconds !== undefined) suggestion.durationSeconds = latest.durationSeconds;
  return suggestion;
}

/** Séries de trabalho (aquecimento não conta no volume). */
export function workingSetCount(sets: readonly SetLog[]): number {
  return sets.filter((set) => !set.isWarmup).length;
}

/**
 * Dupla progressão: se todas as séries válidas atingirem `repMax`, sugere o
 * menor incremento. Só `weight_reps`. Nunca aplica sozinha — retorna sugestão ou null.
 */
export function suggestProgression(
  planExercise: PlanExercise,
  trackingMode: TrackingMode,
  lastSessionSets: readonly SetLog[],
  loadIncrementGrams: number | undefined,
): ProgressionSuggestion | null {
  const { exerciseId, repMax, targetRir, plannedSets } = planExercise;
  if (trackingMode !== 'weight_reps') return null;
  if (repMax === undefined || loadIncrementGrams === undefined || !(loadIncrementGrams > 0)) return null;

  const working = lastSessionSets.filter((set) => set.exerciseId === exerciseId && !set.isWarmup);
  if (working.length === 0 || working.length < plannedSets) return null;

  const allAtTop = working.every(
    (set) =>
      set.reps !== undefined &&
      set.reps >= repMax &&
      (targetRir === undefined || (set.rir !== undefined && set.rir >= targetRir)),
  );
  if (!allAtTop) return null;

  const currentLoadGrams = Math.max(...working.map((set) => set.loadGrams ?? 0));
  return { exerciseId, currentLoadGrams, suggestedLoadGrams: currentLoadGrams + loadIncrementGrams };
}

/** Cria o timer com instantes absolutos. */
export function startRestTimer(nowUtc: IsoUtc, durationSeconds: number): RestTimer {
  const start = Date.parse(nowUtc);
  return {
    startedAtUtc: new Date(start).toISOString(),
    endsAtUtc: new Date(start + durationSeconds * 1000).toISOString(),
  };
}

/** Segundos restantes = max(0, ends_at − agora). Depois do fim: 0, sem tempo extra. */
export function restRemainingSeconds(timer: RestTimer, nowUtc: IsoUtc): number {
  const remainingMs = Date.parse(timer.endsAtUtc) - Date.parse(nowUtc);
  return Math.max(0, Math.ceil(remainingMs / 1000));
}
