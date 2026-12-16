import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate } from '../../domain/types';
import type { LevelProgress, XpEntry, XpModule } from '../../domain/xp';

export interface XpSummary {
  level: LevelProgress;
  /** % de planos cumpridos na semana de `today`; `null` se nada foi planejado. */
  weeklyAdherencePercent: number | null;
}

/**
 * Livro-razão de XP (H13). Os métodos abrem transação própria em `xpLedger`;
 * chamados dentro de outra transação que já inclui `xpLedger` (treino, foco),
 * o Dexie os junta à transação de fora — tudo ou nada.
 */
export class XpRepository {
  constructor(private readonly db: RotinaDB) {}

  /** Grava o award se a `rewardKey` ainda não tem um; devolve `null` se já tinha. */
  async award(_entry: Omit<XpEntry, 'id' | 'entryType' | 'awardKey' | 'reversesId' | 'createdAtUtc'>, _nowUtc: IsoUtc): Promise<XpEntry | null> {
    void this.db;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-105
  }

  /** Estorna o award da `rewardKey` (se houver e ainda não estornado). */
  async reverse(_rewardKey: string, _nowUtc: IsoUtc): Promise<XpEntry | null> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-105
  }

  /** XP líquido (awards + estornos) de uma atividade num dia: base do teto do Foco. */
  async netFor(_module: XpModule, _activityRefId: string, _localDate: LocalDate): Promise<number> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-105
  }

  async summary(_today: LocalDate): Promise<XpSummary> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-105
  }
}
