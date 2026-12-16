import type { RotinaDB } from '../db';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import type { ExpiredChoice, FocusPlan, FocusSession, FocusWeekSummary } from '../../domain/focus';
import type { XpRepository } from './xp-repo';

/**
 * Foco (H11). Um cronômetro aberto por vez (índice `&openSlot`). Concluir grava
 * estado, fim, tempo válido e o XP na MESMA transação; excluir uma sessão
 * premiada lança o estorno na mesma transação.
 */
export class FocusRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly xp: XpRepository,
  ) {}

  /** Sem os arquivados, a menos que `includeArchived`. */
  async listPlans(_includeArchived = false): Promise<FocusPlan[]> {
    void this.db;
    void this.xp;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async savePlan(_plan: Omit<FocusPlan, 'revision' | 'createdAtUtc' | 'updatedAtUtc'> & { id?: string }, _nowUtc: IsoUtc): Promise<FocusPlan> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async archivePlan(_planId: string, _nowUtc: IsoUtc): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async getOpenSession(): Promise<FocusSession | undefined> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  /** Lança erro se já existe sessão ativa ou pausada. */
  async start(_planId: string, _nowUtc: IsoUtc, _timeZoneId: TimeZoneId): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async pause(_sessionId: string, _nowUtc: IsoUtc): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async resume(_sessionId: string, _nowUtc: IsoUtc): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async finish(_sessionId: string, _nowUtc: IsoUtc): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async resolveExpired(_sessionId: string, _choice: ExpiredChoice, _nowUtc: IsoUtc): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async discard(_sessionId: string, _nowUtc: IsoUtc): Promise<FocusSession> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  /** Apaga a sessão concluída e estorna o XP dela, numa transação. */
  async deleteSession(_sessionId: string, _nowUtc: IsoUtc): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async sessionsBetween(_from: LocalDate, _to: LocalDate): Promise<FocusSession[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }

  async weekSummary(_weekOf: LocalDate): Promise<FocusWeekSummary[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-106
  }
}
