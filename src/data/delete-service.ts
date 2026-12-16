import type { RotinaDB } from './db';
import type { ModuleType } from '../domain/types';

/** Exclusão de dados (H9). Cada operação roda numa única transação. */
export class DeleteService {
  constructor(private readonly db: RotinaDB) {}

  /** Remove registros, planos e recorrências do módulo (filhos antes dos pais). */
  async deleteModule(_module: ModuleType): Promise<void> {
    void this.db;
    // SCAFFOLD: substituir em T-009
    throw new Error('não implementado');
  }

  /** Apaga todas as tabelas de dados e a chave local; o app volta ao onboarding. */
  async deleteEverything(): Promise<void> {
    // SCAFFOLD: substituir em T-009
    throw new Error('não implementado');
  }
}
