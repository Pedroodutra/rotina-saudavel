import type { RotinaDB } from '../db';
import type { IsoUtc } from '../../domain/types';
import type { ConsentRecord, ConsentScope } from '../../domain/consent';

/** Consentimentos de Ciclo e Balanço: gravar, revogar e consultar o vigente. */
export class ConsentRepository {
  constructor(private readonly db: RotinaDB) {}

  async grant(_scope: ConsentScope, _policyVersion: string, _nowUtc: IsoUtc): Promise<ConsentRecord> {
    void this.db;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async revoke(_scope: ConsentScope, _nowUtc: IsoUtc): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async isActive(_scope: ConsentScope, _policyVersion: string): Promise<boolean> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }
}
