import type { IsoUtc, LocalDate, ValidationResult } from './types';

/**
 * Ciclo menstrual (H12, seção 4.7). Registro DESCRITIVO: não prevê ovulação nem
 * fase, não muda treino e não recomenda nada. Os dados são cifrados na camada de dados.
 */

/** Versão do texto de consentimento do Ciclo (mudou o texto ⇒ nova versão ⇒ novo consentimento). */
export const CYCLE_CONSENT_VERSION = 'ciclo-consentimento@1';

/** Lista fechada de sintomas (rótulos em pt-BR na UI). */
export const CYCLE_SYMPTOMS = [
  'cramps',
  'headache',
  'bloating',
  'breast_tenderness',
  'mood_changes',
  'fatigue',
  'acne',
  'nausea',
  'back_pain',
] as const;
export type CycleSymptom = (typeof CYCLE_SYMPTOMS)[number];

export type CycleEntryType = 'bleeding_start' | 'daily_log';
export type EnergyLevel = 1 | 2 | 3 | 4 | 5;

export interface CycleEntry {
  id: string;
  entryType: CycleEntryType;
  occurredOn: LocalDate;
  symptoms: CycleSymptom[];
  energyLevel?: EnergyLevel;
  notes?: string;
  createdAtUtc: IsoUtc;
}

export function validateCycleEntry(_entry: CycleEntry): ValidationResult {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
}

/** Mais recentes primeiro (por `occurredOn`, depois `createdAtUtc`). */
export function sortCycleEntries(_entries: readonly CycleEntry[]): CycleEntry[] {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
}
