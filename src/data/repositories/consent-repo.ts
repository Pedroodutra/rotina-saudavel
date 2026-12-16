import type { RotinaDB } from '../db';
import type { IsoUtc } from '../../domain/types';
import { hasActiveConsent, type ConsentRecord, type ConsentScope } from '../../domain/consent';

/**
 * Consentimentos de Ciclo e Balanço: gravar, revogar e consultar o vigente.
 * Ficam em claro (D9). `grant` pode rodar dentro de uma transação maior que inclua `consentRecords`.
 */
export class ConsentRepository {
  constructor(private readonly db: RotinaDB) {}

  async grant(scope: ConsentScope, policyVersion: string, nowUtc: IsoUtc): Promise<ConsentRecord> {
    const record: ConsentRecord = { id: crypto.randomUUID(), scope, policyVersion, grantedAtUtc: nowUtc };
    await this.db.consentRecords.add(record);
    return record;
  }

  /** Marca a revogação em todos os consentimentos vigentes do escopo; não apaga nada. */
  async revoke(scope: ConsentScope, nowUtc: IsoUtc): Promise<void> {
    await this.db.transaction('rw', this.db.consentRecords, async () => {
      await this.db.consentRecords
        .where('scope')
        .equals(scope)
        .filter((r) => r.revokedAtUtc === undefined)
        .modify({ revokedAtUtc: nowUtc });
    });
  }

  async isActive(scope: ConsentScope, policyVersion: string): Promise<boolean> {
    const records = await this.db.consentRecords.where('scope').equals(scope).toArray();
    return hasActiveConsent(records, scope, policyVersion);
  }
}
