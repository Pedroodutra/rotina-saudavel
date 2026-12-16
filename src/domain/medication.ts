import type { IsoUtc, LocalDate, Occurrence, ValidationResult } from './types';

/**
 * Medicamentos e suplementos. O app organiza lembretes e registra o que a
 * pessoa informou; não interpreta a instrução nem calcula dose.
 */
export interface MedicationPlan {
  id: string;
  name: string;
  /** Texto livre, nunca interpretado. */
  instructions: string;
  /** Começa em 1; muda quando nome/instrução/horários mudam. */
  revision: number;
  recurrencePlanId: string;
  startsOn?: LocalDate;
  endsOn?: LocalDate;
  archivedAt?: IsoUtc;
}

/** Estados factuais — só existem após ação explícita da pessoa. */
export type MedicationLogStatus = 'taken' | 'taken_late' | 'not_taken';

/** Fato imutável com snapshot do plano no momento do registro. */
export interface MedicationLog {
  id: string;
  medicationPlanId: string;
  occurrenceKey: string;
  status: MedicationLogStatus;
  nameSnapshot: string;
  instructionsSnapshot: string;
  scheduledAtSnapshot: IsoUtc;
  planRevisionSnapshot: number;
  recordedAtUtc: IsoUtc;
}

/** Como a tela descreve uma ocorrência. Nunca "dose perdida". */
export type OccurrenceResponse =
  | { kind: 'answered'; status: MedicationLogStatus }
  | { kind: 'pending' } // ainda não chegou ou acabou de chegar
  | { kind: 'no_response' }; // passou e não houve registro: "sem resposta registrada"

export type MedicationPlanChanges = Partial<Pick<MedicationPlan, 'name' | 'instructions' | 'startsOn' | 'endsOn'>>;

export function validateMedicationPlan(_plan: MedicationPlan): ValidationResult {
  // SCAFFOLD: substituir em T-003
  throw new Error('não implementado');
}

/** Aplica alterações. Se nome ou instrução mudarem, incrementa `revision`. Registros antigos não mudam. */
export function reviseMedicationPlan(_plan: MedicationPlan, _changes: MedicationPlanChanges): MedicationPlan {
  // SCAFFOLD: substituir em T-003
  throw new Error('não implementado');
}

/** Monta o registro factual com snapshot (nome, instrução, horário planejado, revisão). */
export function buildMedicationLog(
  _plan: MedicationPlan,
  _occurrence: Occurrence,
  _status: MedicationLogStatus,
  _recordedAtUtc: IsoUtc,
  _id: string,
): MedicationLog {
  // SCAFFOLD: substituir em T-003
  throw new Error('não implementado');
}

/** Estado exibido da ocorrência; nada é gravado automaticamente. */
export function describeOccurrenceResponse(
  _occurrence: Occurrence,
  _log: MedicationLog | undefined,
  _nowUtc: IsoUtc,
): OccurrenceResponse {
  // SCAFFOLD: substituir em T-003
  throw new Error('não implementado');
}
