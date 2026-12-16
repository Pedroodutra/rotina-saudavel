import type { Table } from 'dexie';
import type { IsoUtc } from '../domain/types';
import type { WorkoutSession } from '../domain/training/types';
import type { XpEntry } from '../domain/xp';

/**
 * XP retroativo (H13): cada `workoutSession` com `status = 'completed'` sem award
 * recebe 40 XP com `rewardKey = training:occ:<occurrenceKey>`. Idempotente: rodar
 * duas vezes não cria nada novo (o índice único `&awardKey` também protege).
 * Usado no `upgrade` da versão 2 (db.ts) e depois de importar um backup antigo
 * sem `xpLedger` (backup-service), sempre dentro da transação de quem chama.
 * Devolve quantos awards foram criados.
 *
 * Recebe as tabelas (e não o banco) porque no `upgrade` só existe `tx.table(...)`.
 */
export async function backfillTrainingXp(
  _workoutSessions: Table<WorkoutSession, string>,
  _xpLedger: Table<XpEntry, string>,
  _nowUtc: IsoUtc,
): Promise<number> {
  // SCAFFOLD: substituir em T-105. Fica como no-op (e não `throw`) para não
  // quebrar a migração de quem abrir um build intermediário.
  return 0;
}
