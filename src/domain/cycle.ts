import { isLocalDate } from './time';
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

/** Limite da observação livre (caracteres), no espírito dos limites de entrada da D6. */
export const CYCLE_NOTES_MAX_LENGTH = 2000;

const ENTRY_TYPES: readonly CycleEntryType[] = ['bleeding_start', 'daily_log'];
const SYMPTOM_SET: ReadonlySet<string> = new Set(CYCLE_SYMPTOMS);

/** Confere tipo, data, sintomas (lista fechada, sem repetição), energia 1–5 e observação. */
export function validateCycleEntry(entry: CycleEntry): ValidationResult {
  const errors: string[] = [];

  if (!ENTRY_TYPES.includes(entry.entryType)) errors.push('Tipo de registro desconhecido.');

  if (typeof entry.occurredOn !== 'string' || !isLocalDate(entry.occurredOn)) {
    errors.push('Data inválida: use uma data real no formato AAAA-MM-DD.');
  }

  if (!Array.isArray(entry.symptoms)) {
    errors.push('Sintomas devem ser uma lista.');
  } else {
    if (entry.symptoms.some((s) => !SYMPTOM_SET.has(s))) errors.push('Há sintoma fora da lista.');
    if (new Set(entry.symptoms).size !== entry.symptoms.length) errors.push('Há sintoma repetido.');
  }

  if (entry.energyLevel !== undefined) {
    const level: unknown = entry.energyLevel;
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 5) {
      errors.push('Energia deve ser um número inteiro de 1 a 5.');
    }
  }

  if (entry.notes !== undefined) {
    if (typeof entry.notes !== 'string') errors.push('Observação deve ser texto.');
    else if (entry.notes.length > CYCLE_NOTES_MAX_LENGTH) {
      errors.push(`Observação longa demais (máximo de ${CYCLE_NOTES_MAX_LENGTH} caracteres).`);
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Mais recentes primeiro (por `occurredOn`, depois `createdAtUtc`). */
export function sortCycleEntries(entries: readonly CycleEntry[]): CycleEntry[] {
  // Datas AAAA-MM-DD e ISO UTC ordenam corretamente como texto.
  return [...entries].sort(
    (a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAtUtc.localeCompare(a.createdAtUtc),
  );
}
