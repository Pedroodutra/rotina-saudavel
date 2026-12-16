import type { ProfileRecord, RotinaDB } from '../db';
import type { IsoUtc } from '../../domain/types';

/** Versão do texto de confirmação 18+ exibido no onboarding. */
export const ADULT_NOTICE_VERSION = '2026-12-16';

export class ProfileRepository {
  constructor(private readonly db: RotinaDB) {}

  async get(): Promise<ProfileRecord | undefined> {
    void this.db;
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Grava só `adultConfirmedAt` + versão do texto + fuso (sem data de nascimento). */
  async confirmAdult(_nowUtc: IsoUtc, _noticeVersion: string = ADULT_NOTICE_VERSION): Promise<ProfileRecord> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async update(_changes: Partial<Omit<ProfileRecord, 'id' | 'adultConfirmedAt' | 'adultNoticeVersion'>>): Promise<void> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }
}
