import type { RotinaDB } from '../db';
import type { FieldCipher } from '../field-cipher';
import type { IsoUtc, LocalDate, Occurrence, RecurrencePlan, RecurrenceRule } from '../../domain/types';
import type { MedicationLog, MedicationLogStatus, MedicationPlan, MedicationPlanChanges } from '../../domain/medication';

/** Os campos sensíveis são cifrados/decifrados aqui; a UI só vê o tipo de domínio. */
export class MedicationRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
  ) {}

  async listActive(): Promise<Array<{ plan: MedicationPlan; recurrence: RecurrencePlan }>> {
    void this.db;
    void this.cipher;
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Cria plano + RecurrencePlan na mesma transação. */
  async create(
    _input: Pick<MedicationPlan, 'name' | 'instructions'> & { startsOn?: LocalDate; endsOn?: LocalDate },
    _rule: RecurrenceRule,
    _today: LocalDate,
  ): Promise<MedicationPlan> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Edita via `reviseMedicationPlan` (nova revisão); registros antigos ficam intactos. */
  async update(_planId: string, _changes: MedicationPlanChanges, _rule?: RecurrenceRule): Promise<MedicationPlan> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async archive(_planId: string, _nowUtc: IsoUtc): Promise<void> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Grava o fato com snapshot. Idempotente por `occurrenceKey`: se já existe, devolve o existente. */
  async record(_occurrence: Occurrence, _status: MedicationLogStatus, _nowUtc: IsoUtc): Promise<MedicationLog> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async logsBetween(_fromUtc: IsoUtc, _toUtc: IsoUtc): Promise<MedicationLog[]> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }
}
