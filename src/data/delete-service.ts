import { USER_DATA_TABLES, type RotinaDB, type UserDataTable } from './db';
import type { ModuleType } from '../domain/types';

/** Tabelas de cada módulo, filhos antes dos pais. A recorrência é tratada à parte. */
const MODULE_TABLES: Record<ModuleType, readonly UserDataTable[]> = {
  water: ['waterLogs', 'waterSettings'],
  medication: ['medicationLogs', 'medicationPlans'],
  training: ['restTimers', 'setLogs', 'workoutSessions', 'trainingQueue', 'trainingPlans', 'exercises'],
};

/** Exclusão de dados (H9). Cada operação roda numa única transação. */
export class DeleteService {
  constructor(private readonly db: RotinaDB) {}

  /** Remove registros, planos e recorrências do módulo (filhos antes dos pais). */
  async deleteModule(module: ModuleType): Promise<void> {
    const names = MODULE_TABLES[module];
    const tables = [...names.map((t) => this.db.table(t)), this.db.recurrencePlans];
    await this.db.transaction('rw', tables, async () => {
      for (const t of names) await this.db.table(t).clear();
      await this.db.recurrencePlans.where('moduleType').equals(module).delete();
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
