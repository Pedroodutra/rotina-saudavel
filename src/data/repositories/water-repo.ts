import type { RotinaDB, WaterSettingsRecord } from '../db';
import { assertTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { IsoUtc, LocalDate, RecurrencePlan, TimeZoneId, ValidationResult } from '../../domain/types';
import {
  validateWaterSettings,
  validateWaterWindow,
  type WaterLog,
  type WaterSettings,
  type WaterWindow,
} from '../../domain/water';

const SETTINGS_ID: WaterSettingsRecord['id'] = 'singleton';
/** Maior deslocamento de fuso existente (UTC±14h): margem para buscar um dia local por índice UTC. */
const MAX_TZ_OFFSET_MS = 14 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function assertValid(result: ValidationResult): void {
  if (!result.ok) throw new Error(result.errors.join(' '));
}

export class WaterRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Configuração atual (settings + plano de recorrência daily_window), se existir. */
  async getConfig(): Promise<{ settings: WaterSettings; plan: RecurrencePlan } | undefined> {
    return this.db.transaction('r', this.db.waterSettings, this.db.recurrencePlans, async () => {
      const record = await this.db.waterSettings.get(SETTINGS_ID);
      if (!record) return undefined;
      const plan = await this.db.recurrencePlans.get(record.recurrencePlanId);
      if (!plan) return undefined;
      const { id: _id, ...settings } = record;
      return { settings, plan };
    });
  }

  /** Cria/atualiza settings e o RecurrencePlan na mesma transação (valida com o domínio antes). */
  async saveConfig(
    window: WaterWindow,
    settings: Omit<WaterSettings, 'recurrencePlanId'>,
    timeZoneId: TimeZoneId,
    today: LocalDate,
  ): Promise<void> {
    assertValid(validateWaterWindow(window));
    const rule = { type: 'daily_window', start: window.start, end: window.end, intervalMinutes: window.intervalMinutes } as const;
    assertValid(validateWaterSettings({ ...settings, recurrencePlanId: '' }));
    if (!isLocalDate(today)) throw new Error(`Data inválida: "${today}" (use AAAA-MM-DD).`);
    assertTimeZone(timeZoneId);

    await this.db.transaction('rw', this.db.waterSettings, this.db.recurrencePlans, async () => {
      const current = await this.db.waterSettings.get(SETTINGS_ID);
      const existingPlan = current ? await this.db.recurrencePlans.get(current.recurrencePlanId) : undefined;
      const plan: RecurrencePlan = {
        id: existingPlan?.id ?? crypto.randomUUID(),
        moduleType: 'water',
        rule,
        // A âncora original é mantida ao editar: a janela diária não depende dela.
        anchorDate: existingPlan?.anchorDate ?? today,
        timeZoneId,
        enabled: true,
      };
      const record: WaterSettingsRecord = { ...settings, recurrencePlanId: plan.id, id: SETTINGS_ID };
      await this.db.recurrencePlans.put(plan);
      await this.db.waterSettings.put(record);
    });
  }

  /** Registra consumo. Com `occurrenceKey`, um segundo registro do mesmo lembrete é ignorado. */
  async addLog(log: Omit<WaterLog, 'id'>): Promise<WaterLog> {
    if (!Number.isInteger(log.amountMl) || log.amountMl <= 0) {
      throw new Error('A quantidade deve ser um número inteiro de ml maior que zero.');
    }
    const record: WaterLog = { ...log, id: crypto.randomUUID() };
    if (record.occurrenceKey === undefined) delete record.occurrenceKey;
    const key = record.occurrenceKey;

    return this.db.transaction('rw', this.db.waterLogs, async () => {
      if (key !== undefined) {
        const existing = await this.db.waterLogs.where('occurrenceKey').equals(key).first();
        if (existing) return existing;
      }
      await this.db.waterLogs.add(record);
      return record;
    });
  }

  async removeLog(id: string): Promise<void> {
    await this.db.waterLogs.delete(id);
  }

  /** Registros cujo instante cai no dia local dado. */
  async logsOn(date: LocalDate, timeZoneId: TimeZoneId): Promise<WaterLog[]> {
    if (!isLocalDate(date)) throw new Error(`Data inválida: "${date}" (use AAAA-MM-DD).`);
    const dayStartUtc = Date.parse(`${date}T00:00:00.000Z`);
    const candidates = await this.logsBetween(
      new Date(dayStartUtc - MAX_TZ_OFFSET_MS).toISOString(),
      new Date(dayStartUtc + DAY_MS + MAX_TZ_OFFSET_MS).toISOString(),
    );
    return candidates.filter((log) => utcToLocalDate(log.occurredAtUtc, timeZoneId) === date);
  }

  /** Intervalo semiaberto `[fromUtc, toUtc)`, em ordem cronológica. */
  async logsBetween(fromUtc: IsoUtc, toUtc: IsoUtc): Promise<WaterLog[]> {
    return this.db.waterLogs.where('occurredAtUtc').between(fromUtc, toUtc, true, false).toArray();
  }
}
