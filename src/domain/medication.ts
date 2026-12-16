import { isLocalDate } from './time';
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

/**
 * Alterações de um plano. Campo ausente (`undefined`) = não mexe; nas datas,
 * `null` = remover (a pessoa apagou o Início/Fim).
 */
export interface MedicationPlanChanges {
  name?: string;
  instructions?: string;
  startsOn?: LocalDate | null;
  endsOn?: LocalDate | null;
}

/** Nome obrigatório; instrução é texto livre; datas opcionais válidas com início <= fim; revisão inteira >= 1. */
export function validateMedicationPlan(plan: MedicationPlan): ValidationResult {
  const errors: string[] = [];
  if (plan.name.trim() === '') errors.push('Informe o nome do medicamento ou suplemento.');
  const startsOk = plan.startsOn === undefined || isLocalDate(plan.startsOn);
  const endsOk = plan.endsOn === undefined || isLocalDate(plan.endsOn);
  if (!startsOk) errors.push('Data de início inválida (use AAAA-MM-DD).');
  if (!endsOk) errors.push('Data de fim inválida (use AAAA-MM-DD).');
  if (startsOk && endsOk && plan.startsOn !== undefined && plan.endsOn !== undefined && plan.startsOn > plan.endsOn) {
    errors.push('A data de início deve ser igual ou anterior à data de fim.');
  }
  if (!Number.isInteger(plan.revision) || plan.revision < 1) {
    errors.push('A revisão do plano deve ser um número inteiro a partir de 1.');
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * Aplica alterações. Se nome ou instrução mudarem, incrementa `revision`. Registros antigos não mudam.
 * Datas: `null` remove; mudar só datas não cria revisão.
 */
export function reviseMedicationPlan(plan: MedicationPlan, changes: MedicationPlanChanges): MedicationPlan {
  const next: MedicationPlan = { ...plan };
  if (changes.name !== undefined) next.name = changes.name;
  if (changes.instructions !== undefined) next.instructions = changes.instructions;
  if (changes.startsOn === null) delete next.startsOn;
  else if (changes.startsOn !== undefined) next.startsOn = changes.startsOn;
  if (changes.endsOn === null) delete next.endsOn;
  else if (changes.endsOn !== undefined) next.endsOn = changes.endsOn;
  const textChanged = next.name !== plan.name || next.instructions !== plan.instructions;
  if (textChanged) next.revision = plan.revision + 1;
  return next;
}

/** Monta o registro factual com snapshot (nome, instrução, horário planejado, revisão). */
export function buildMedicationLog(
  plan: MedicationPlan,
  occurrence: Occurrence,
  status: MedicationLogStatus,
  recordedAtUtc: IsoUtc,
  id: string,
): MedicationLog {
  return {
    id,
    medicationPlanId: plan.id,
    occurrenceKey: occurrence.occurrenceKey,
    status,
    nameSnapshot: plan.name,
    instructionsSnapshot: plan.instructions,
    scheduledAtSnapshot: occurrence.scheduledAtUtc,
    planRevisionSnapshot: plan.revision,
    recordedAtUtc,
  };
}

/**
 * Estado exibido da ocorrência; nada é gravado automaticamente.
 * Com registro: a resposta informada. Sem registro: `pending` até o horário
 * planejado (inclusive) e `no_response` depois — nunca vira `not_taken`.
 */
export function describeOccurrenceResponse(
  occurrence: Occurrence,
  log: MedicationLog | undefined,
  nowUtc: IsoUtc,
): OccurrenceResponse {
  if (log) return { kind: 'answered', status: log.status };
  return Date.parse(nowUtc) > Date.parse(occurrence.scheduledAtUtc) ? { kind: 'no_response' } : { kind: 'pending' };
}
