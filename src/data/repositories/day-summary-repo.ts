import type { DaySummary } from '../../domain/day-summary';
import type { DayNotificationState } from '../../domain/day-notification';
import type { Streak } from '../../domain/streak';
import type { IsoUtc, LocalDate } from '../../domain/types';
import type { RotinaDB } from '../db';

/**
 * Junta água, refeições com horário, remédios e treino do dia (H23) e monta o
 * estado da notificação (H21/H22). Só lê.
 */
export class DaySummaryRepository {
  constructor(private readonly db: RotinaDB) {}

  async summary(_date: LocalDate, _nowUtc: IsoUtc): Promise<DaySummary> {
    // SCAFFOLD: substituir em T-319
    void this.db;
    throw new Error('não implementado');
  }

  /** Dias seguidos com algum registro (só lido quando o contador está ligado). */
  async streak(_today: LocalDate): Promise<Streak> {
    // SCAFFOLD: substituir em T-319
    throw new Error('não implementado');
  }

  /** Estado da notificação do dia (preferências + resumo + refeições pendentes). */
  async notificationState(_date: LocalDate, _nowUtc: IsoUtc): Promise<DayNotificationState> {
    // SCAFFOLD: substituir em T-323
    throw new Error('não implementado');
  }
}
