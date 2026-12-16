import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate, RecurrencePlan, TimeZoneId } from '../../domain/types';
import type { WaterLog, WaterSettings, WaterWindow } from '../../domain/water';

export class WaterRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Configuração atual (settings + plano de recorrência daily_window), se existir. */
  async getConfig(): Promise<{ settings: WaterSettings; plan: RecurrencePlan } | undefined> {
    void this.db;
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Cria/atualiza settings e o RecurrencePlan na mesma transação (valida com o domínio antes). */
  async saveConfig(
    _window: WaterWindow,
    _settings: Omit<WaterSettings, 'recurrencePlanId'>,
    _timeZoneId: TimeZoneId,
    _today: LocalDate,
  ): Promise<void> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Registra consumo. Com `occurrenceKey`, um segundo registro do mesmo lembrete é ignorado. */
  async addLog(_log: Omit<WaterLog, 'id'>): Promise<WaterLog> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async removeLog(_id: string): Promise<void> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  /** Registros cujo instante cai no dia local dado. */
  async logsOn(_date: LocalDate, _timeZoneId: TimeZoneId): Promise<WaterLog[]> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }

  async logsBetween(_fromUtc: IsoUtc, _toUtc: IsoUtc): Promise<WaterLog[]> {
    // SCAFFOLD: substituir em T-007
    throw new Error('não implementado');
  }
}
