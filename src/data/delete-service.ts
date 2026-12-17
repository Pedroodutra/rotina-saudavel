import { USER_DATA_TABLES, type ProfileRecord, type RotinaDB, type UserDataTable } from './db';
import type { DataModule, ModuleType } from '../domain/types';
import type { ConsentScope } from '../domain/consent';
import type { XpEntry } from '../domain/xp';

const PROFILE_ID: ProfileRecord['id'] = 'singleton';

/** O que cada módulo apaga além das próprias tabelas (D11). */
interface ModulePlan {
  /** Tabelas limpas por inteiro, filhos antes dos pais. */
  tables: readonly UserDataTable[];
  /** Recorrências do módulo (só os do corte 1 têm). */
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
    tables: ['restTimers', 'setLogs', 'workoutSessions', 'trainingQueue', 'trainingPlans', 'exercises'],
    recurrence: 'training',
    xpModule: 'training',
  },
  nutrition: { tables: ['mealItems', 'mealRecords', 'mealTemplates', 'foods', 'dietGoals', 'nutritionDays'] },
  focus: { tables: ['focusSessions', 'focusPlans'], xpModule: 'focus' },
  cycle: { tables: ['cycleEntries'], consent: { scope: 'cycle', flag: 'cycleEnabled' } },
  energy: { tables: ['weightLogs', 'energyProfiles'], consent: { scope: 'energy', flag: 'energyEnabled' } },
};

/** Exclusão de dados (H9/D11). Cada operação roda numa única transação. */
export class DeleteService {
  constructor(private readonly db: RotinaDB) {}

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

  /** Apaga todas as tabelas de dados e a chave local; o app volta ao onboarding. */
  async deleteEverything(): Promise<void> {
    const tables = [...USER_DATA_TABLES.map((t) => this.db.table(t)), this.db.keys];
    await this.db.transaction('rw', tables, async () => {
      for (const t of tables) await t.clear();
    });
  }
}
