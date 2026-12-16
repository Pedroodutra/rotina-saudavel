import type { MedicationLogRecord, MedicationPlanRecord, RotinaDB } from '../db';
import type { FieldCipher } from '../field-cipher';
import { validateRule } from '../../domain/recurrence';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, Occurrence, RecurrencePlan, RecurrenceRule, ValidationResult } from '../../domain/types';
import {
  buildMedicationLog,
  reviseMedicationPlan,
  validateMedicationPlan,
  type MedicationLog,
  type MedicationLogStatus,
  type MedicationPlan,
  type MedicationPlanChanges,
} from '../../domain/medication';

function assertValid(result: ValidationResult): void {
  if (!result.ok) throw new Error(result.errors.join(' '));
}

function sameRule(a: RecurrenceRule, b: RecurrenceRule): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Os campos sensíveis são cifrados/decifrados aqui; a UI só vê o tipo de domínio.
 *
 * WebCrypto devolve promises que não são do IndexedDB: aguardá-las dentro de
 * `db.transaction` faria a transação ser confirmada no meio. Por isso cifrar e
 * decifrar acontecem sempre antes ou depois da transação, nunca dentro.
 */
export class MedicationRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
  ) {}

  async listActive(): Promise<Array<{ plan: MedicationPlan; recurrence: RecurrencePlan }>> {
    const rows = await this.db.transaction('r', this.db.medicationPlans, this.db.recurrencePlans, async () => {
      const plans = await this.db.medicationPlans.filter((p) => p.archivedAt === undefined).toArray();
      const recurrences = await this.db.recurrencePlans.bulkGet(plans.map((p) => p.recurrencePlanId));
      return plans.flatMap((record, i) => {
        const recurrence = recurrences[i];
        return recurrence ? [{ record, recurrence }] : [];
      });
    });
    return Promise.all(rows.map(async ({ record, recurrence }) => ({ plan: await this.decryptPlan(record), recurrence })));
  }

  /** Cria plano + RecurrencePlan na mesma transação. */
  async create(
    input: Pick<MedicationPlan, 'name' | 'instructions'> & { startsOn?: LocalDate; endsOn?: LocalDate },
    rule: RecurrenceRule,
    today: LocalDate,
  ): Promise<MedicationPlan> {
    const recurrence: RecurrencePlan = {
      id: crypto.randomUUID(),
      moduleType: 'medication',
      rule,
      anchorDate: input.startsOn ?? today,
      timeZoneId: deviceTimeZone(),
      enabled: true,
    };
    if (input.endsOn !== undefined) recurrence.endDate = input.endsOn;
    const plan: MedicationPlan = {
      id: crypto.randomUUID(),
      name: input.name,
      instructions: input.instructions,
      revision: 1,
      recurrencePlanId: recurrence.id,
    };
    if (input.startsOn !== undefined) plan.startsOn = input.startsOn;
    if (input.endsOn !== undefined) plan.endsOn = input.endsOn;
    assertValid(validateMedicationPlan(plan));
    assertValid(validateRule(rule));

    const record = await this.encryptPlan(plan);
    await this.db.transaction('rw', this.db.medicationPlans, this.db.recurrencePlans, async () => {
      await this.db.recurrencePlans.add(recurrence);
      await this.db.medicationPlans.add(record);
    });
    return plan;
  }

  /**
   * Edita via `reviseMedicationPlan` (nova revisão); registros antigos ficam intactos.
   * Mudança de horários (`rule`) também conta como nova revisão.
   *
   * Datas (`null` = remover) atualizam a recorrência sem criar revisão:
   * - Fim removido: some o `endDate`.
   * - Início removido: `anchorDate` vira o menor entre a âncora atual e `today`.
   *   Se o início antigo era futuro, o plano passa a valer a partir de hoje; se já
   *   tinha passado, a âncora fica igual (não muda a fase de "a cada N dias" nem
   *   inventa ocorrências antes do início real). A âncora original de criação não
   *   é guardada quando havia Início, por isso não dá para "voltar" a ela.
   *
   * @param today data local de hoje; padrão: agora no fuso da recorrência.
   */
  async update(
    planId: string,
    changes: MedicationPlanChanges,
    rule?: RecurrenceRule,
    today?: LocalDate,
  ): Promise<MedicationPlan> {
    const [stored, recurrence] = await this.db.transaction('r', this.db.medicationPlans, this.db.recurrencePlans, async () => {
      const p = await this.db.medicationPlans.get(planId);
      return [p, p ? await this.db.recurrencePlans.get(p.recurrencePlanId) : undefined] as const;
    });
    if (!stored || !recurrence) throw new Error(`Medicamento não encontrado: ${planId}.`);
    const current = await this.decryptPlan(stored);

    const revised = reviseMedicationPlan(current, changes);
    const ruleChanged = rule !== undefined && !sameRule(rule, recurrence.rule);
    if (ruleChanged && revised.revision === current.revision) revised.revision = current.revision + 1;
    assertValid(validateMedicationPlan(revised));
    if (rule) assertValid(validateRule(rule));

    const nextRecurrence: RecurrencePlan = { ...recurrence, rule: rule ?? recurrence.rule };
    if (revised.startsOn !== undefined) {
      nextRecurrence.anchorDate = revised.startsOn;
    } else if (current.startsOn !== undefined) {
      const localToday = today ?? utcToLocalDate(new Date().toISOString(), recurrence.timeZoneId);
      nextRecurrence.anchorDate = recurrence.anchorDate < localToday ? recurrence.anchorDate : localToday;
    }
    if (revised.endsOn !== undefined) nextRecurrence.endDate = revised.endsOn;
    else if (current.endsOn !== undefined) delete nextRecurrence.endDate;

    const record = await this.encryptPlan(revised);
    await this.db.transaction('rw', this.db.medicationPlans, this.db.recurrencePlans, async () => {
      await this.db.recurrencePlans.put(nextRecurrence);
      await this.db.medicationPlans.put(record);
    });
    return revised;
  }

  async archive(planId: string, nowUtc: IsoUtc): Promise<void> {
    const updated = await this.db.medicationPlans.update(planId, { archivedAt: nowUtc });
    if (updated === 0) throw new Error(`Medicamento não encontrado: ${planId}.`);
  }

  /** Grava o fato com snapshot. Idempotente por `occurrenceKey`: se já existe, devolve o existente. */
  async record(occurrence: Occurrence, status: MedicationLogStatus, nowUtc: IsoUtc): Promise<MedicationLog> {
    if (occurrence.moduleType !== 'medication') throw new Error('A ocorrência não é de medicamento.');
    const existing = await this.db.medicationLogs.where('occurrenceKey').equals(occurrence.occurrenceKey).first();
    if (existing) return this.decryptLog(existing);

    // `occurrence.planId` é o id do RecurrencePlan (é ele que `expandPlan` expande).
    const stored = await this.db.medicationPlans.where('recurrencePlanId').equals(occurrence.planId).first();
    if (!stored) throw new Error(`Nenhum medicamento usa a recorrência ${occurrence.planId}.`);
    const log = buildMedicationLog(await this.decryptPlan(stored), occurrence, status, nowUtc, crypto.randomUUID());
    const { nameSnapshot: _name, instructionsSnapshot: _instructions, ...plain } = log;
    // O snapshot cifrado é cópia dos campos cifrados da revisão atual do plano.
    const record: MedicationLogRecord = {
      ...plain,
      nameSnapshotEnc: stored.nameEnc,
      instructionsSnapshotEnc: stored.instructionsEnc,
    };

    // Verificar-e-gravar na mesma transação: toques simultâneos são serializados e o segundo vê o primeiro.
    const winner = await this.db.transaction('rw', this.db.medicationLogs, async () => {
      const raced = await this.db.medicationLogs.where('occurrenceKey').equals(occurrence.occurrenceKey).first();
      if (raced) return raced;
      await this.db.medicationLogs.add(record);
      return undefined;
    });
    return winner ? this.decryptLog(winner) : log;
  }

  /** Intervalo semiaberto `[fromUtc, toUtc)` por `recordedAtUtc`, em ordem cronológica. */
  async logsBetween(fromUtc: IsoUtc, toUtc: IsoUtc): Promise<MedicationLog[]> {
    const records = await this.db.medicationLogs.where('recordedAtUtc').between(fromUtc, toUtc, true, false).toArray();
    return Promise.all(records.map((r) => this.decryptLog(r)));
  }

  private async encryptPlan(plan: MedicationPlan): Promise<MedicationPlanRecord> {
    const { name, instructions, ...rest } = plan;
    const [nameEnc, instructionsEnc] = await Promise.all([this.cipher.encrypt(name), this.cipher.encrypt(instructions)]);
    return { ...rest, nameEnc, instructionsEnc };
  }

  private async decryptPlan(record: MedicationPlanRecord): Promise<MedicationPlan> {
    const { nameEnc, instructionsEnc, ...rest } = record;
    const [name, instructions] = await Promise.all([this.cipher.decrypt(nameEnc), this.cipher.decrypt(instructionsEnc)]);
    return { ...rest, name, instructions };
  }

  private async decryptLog(record: MedicationLogRecord): Promise<MedicationLog> {
    const { nameSnapshotEnc, instructionsSnapshotEnc, ...rest } = record;
    const [nameSnapshot, instructionsSnapshot] = await Promise.all([
      this.cipher.decrypt(nameSnapshotEnc),
      this.cipher.decrypt(instructionsSnapshotEnc),
    ]);
    return { ...rest, nameSnapshot, instructionsSnapshot };
  }
}
