import { ALL_DATA_TABLES, type DataTable, type ProfileRecord, type RotinaDB } from './db';
import type { EventQueueDB } from './event-queue';
import type { DataModule, ModuleType } from '../domain/types';
import type { ConsentScope } from '../domain/consent';
import type { XpEntry } from '../domain/xp';

const PROFILE_ID: ProfileRecord['id'] = 'singleton';

/** O que cada módulo apaga além das próprias tabelas (D11). */
interface ModulePlan {
  /** Tabelas limpas por inteiro, filhos antes dos pais. */
  tables: readonly DataTable[];
  /** Recorrências do módulo (água, remédio, treino e, no corte 3, os horários de refeição). */
  recurrence?: ModuleType;
  /** XP do próprio módulo no ledger. */
  xpModule?: XpEntry['module'];
  /** Consentimentos do escopo (vigentes e revogados) e flag do perfil desligado. */
  consent?: { scope: ConsentScope; flag: 'cycleEnabled' | 'energyEnabled' };
}

const MODULES: Record<DataModule, ModulePlan> = {
  water: { tables: ['waterLogs', 'waterSettings'], recurrence: 'water' },
  medication: { tables: ['medicationLogs', 'medicationPlans'], recurrence: 'medication' },
  training: {
    tables: ['trainingCarryovers', 'restTimers', 'setLogs', 'workoutSessions', 'trainingQueue', 'trainingPlans', 'exercises'],
    recurrence: 'training',
    xpModule: 'training',
  },
  nutrition: {
    tables: [
      'mealDayStatus',
      'mealSchedules',
      'foodPrefs',
      'mealItems',
      'mealRecords',
      'mealTemplates',
      'foods',
      'dietGoals',
      'nutritionDays',
    ],
    recurrence: 'meal',
  },
  focus: { tables: ['focusSessions', 'focusPlans'], xpModule: 'focus' },
  cycle: { tables: ['cycleEntries'], consent: { scope: 'cycle', flag: 'cycleEnabled' } },
  energy: { tables: ['weightLogs', 'energyProfiles'], consent: { scope: 'energy', flag: 'energyEnabled' } },
};

/**
 * "Apagar tudo" apagou o banco principal, mas a fila de eventos do SW não foi
 * esvaziada. A tela oferece "tentar de novo" com `DeleteService.clearEventQueue`.
 */
export class EventQueueClearError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Os dados foram excluídos, mas a fila de eventos do service worker não foi limpa.', options);
    this.name = 'EventQueueClearError';
  }
}

/**
 * Exclusão de dados (H9/D11). Cada operação roda numa única transação do banco
 * principal. A fila de eventos do service worker (D3-12) é outro IndexedDB:
 * "apagar tudo" a esvazia logo depois da transação principal.
 */
export class DeleteService {
  constructor(
    private readonly db: RotinaDB,
    private readonly eventQueue?: EventQueueDB,
  ) {}

  /** Remove registros, planos, recorrências, XP e consentimentos do módulo. */
  async deleteModule(module: DataModule): Promise<void> {
    const plan = MODULES[module];
    const names: string[] = [...plan.tables];
    if (plan.recurrence) names.push('recurrencePlans');
    if (plan.xpModule) names.push('xpLedger');
    if (plan.consent) names.push('consentRecords', 'profile');
    const tables = names.map((t) => this.db.table(t));
    await this.db.transaction('rw', tables, async () => {
      for (const t of plan.tables) await this.db.table(t).clear();
      if (plan.recurrence) await this.db.recurrencePlans.where('moduleType').equals(plan.recurrence).delete();
      if (plan.xpModule) await this.db.xpLedger.where('module').equals(plan.xpModule).delete();
      if (plan.consent) {
        await this.db.consentRecords.where('scope').equals(plan.consent.scope).delete();
        // Chave literal (e não computada): o tipo das chaves aninhadas do perfil não aceita `{ [string]: boolean }`.
        await this.db.profile.update(
          PROFILE_ID,
          plan.consent.flag === 'cycleEnabled' ? { cycleEnabled: false } : { energyEnabled: false },
        );
      }
    });
  }

  /**
   * Apaga todas as tabelas de dados, a chave local e a fila de eventos do SW;
   * o app volta ao onboarding. A fila é limpa depois: se a transação principal
   * falhar, nenhum evento pendente se perde. Se só a fila falhar, lança
   * `EventQueueClearError` (o banco principal já foi apagado).
   */
  async deleteEverything(): Promise<void> {
    const tables = [...ALL_DATA_TABLES.map((t) => this.db.table(t)), this.db.keys];
    await this.db.transaction('rw', tables, async () => {
      for (const t of tables) await t.clear();
    });
    await this.clearEventQueue();
  }

  /** Esvazia a fila de eventos do SW. Falha ⇒ `EventQueueClearError`. */
  async clearEventQueue(): Promise<void> {
    try {
      await this.eventQueue?.events.clear();
    } catch (cause) {
      throw new EventQueueClearError({ cause });
    }
  }
}
