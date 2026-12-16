import type { ProfileRecord, RotinaDB } from '../db';
import { assertTimeZone, deviceTimeZone } from '../../domain/time';
import type { IsoUtc } from '../../domain/types';

/** Versão do texto de confirmação 18+ exibido no onboarding. */
export const ADULT_NOTICE_VERSION = '2026-12-16';

const PROFILE_ID: ProfileRecord['id'] = 'singleton';

export class ProfileRepository {
  constructor(private readonly db: RotinaDB) {}

  async get(): Promise<ProfileRecord | undefined> {
    return this.db.profile.get(PROFILE_ID);
  }

  /** Grava só `adultConfirmedAt` + versão do texto + fuso (sem data de nascimento). */
  async confirmAdult(nowUtc: IsoUtc, noticeVersion: string = ADULT_NOTICE_VERSION): Promise<ProfileRecord> {
    return this.db.transaction('rw', this.db.profile, async () => {
      const current = await this.db.profile.get(PROFILE_ID);
      // Preferências já escolhidas sobrevivem a uma nova confirmação (ex.: texto 18+ atualizado).
      const record: ProfileRecord = {
        ...current,
        id: PROFILE_ID,
        adultConfirmedAt: nowUtc,
        adultNoticeVersion: noticeVersion,
        timeZoneId: current?.timeZoneId ?? deviceTimeZone(),
        showReminderDetails: current?.showReminderDetails ?? false,
      };
      await this.db.profile.put(record);
      return record;
    });
  }

  async update(changes: Partial<Omit<ProfileRecord, 'id' | 'adultConfirmedAt' | 'adultNoticeVersion'>>): Promise<void> {
    if (changes.timeZoneId !== undefined) assertTimeZone(changes.timeZoneId);
    const updated = await this.db.profile.update(PROFILE_ID, changes);
    if (updated === 0) throw new Error('Perfil inexistente: confirme a maioridade antes de alterar preferências.');
  }
}
