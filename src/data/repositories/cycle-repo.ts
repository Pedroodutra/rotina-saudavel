import type { RotinaDB } from '../db';
import type { FieldCipher } from '../field-cipher';
import type { IsoUtc } from '../../domain/types';
import type { CycleEntry } from '../../domain/cycle';
import type { ConsentRepository } from './consent-repo';

/**
 * Ciclo (H12). Tudo cifrado (sealJson/openJson). Ligar grava o consentimento e
 * `profile.cycleEnabled = true` na mesma transação; desligar só esconde (não apaga).
 * Apagar os dados do Ciclo é `DeleteService.deleteModule('cycle')` (T-109).
 */
export class CycleRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
    private readonly consent: ConsentRepository,
  ) {}

  async enable(_nowUtc: IsoUtc): Promise<void> {
    void this.db;
    void this.cipher;
    void this.consent;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async disable(): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async isEnabled(): Promise<boolean> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  /** Mais recentes primeiro. */
  async list(): Promise<CycleEntry[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async save(_entry: Omit<CycleEntry, 'id' | 'createdAtUtc'> & { id?: string }, _nowUtc: IsoUtc): Promise<CycleEntry> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }

  async remove(_entryId: string): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-107
  }
}
