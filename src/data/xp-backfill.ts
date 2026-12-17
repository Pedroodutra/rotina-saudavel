import type { Table } from 'dexie';
import type { IsoUtc } from '../domain/types';
import type { WorkoutSession } from '../domain/training/types';
import { deviceTimeZone, utcToLocalDate } from '../domain/time';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, buildAward, trainingRewardKey, type XpEntry } from '../domain/xp';

/**
 * XP retroativo (H13): cada `workoutSession` com `status = 'completed'` sem award
 * recebe 40 XP com `rewardKey = training:occ:<occurrenceKey>`. Idempotente: rodar
 * duas vezes não cria nada novo (o índice único `&awardKey` também protege).
 * Usado no `upgrade` da versão 2 (db.ts) e depois de importar um backup antigo
 * sem `xpLedger` (backup-service), sempre dentro da transação de quem chama.
 * Devolve quantos awards foram criados.
 *
 * Recebe as tabelas (e não o banco) porque no `upgrade` só existe `tx.table(...)`.
 * Só operações do IndexedDB e código síncrono aqui: nada de WebCrypto (encerraria a transação).
 * A data local usa o fuso do aparelho (o perfil não está entre as tabelas recebidas).
 */
export async function backfillTrainingXp(
  workoutSessions: Table<WorkoutSession, string>,
  xpLedger: Table<XpEntry, string>,
  nowUtc: IsoUtc,
): Promise<number> {
  const completed = await workoutSessions.where('status').equals('completed').toArray();
  const timeZoneId = deviceTimeZone();
  const seen = new Set<string>();
  const awards: XpEntry[] = [];
  for (const session of completed) {
    const rewardKey = trainingRewardKey(session.occurrenceKey);
    if (seen.has(rewardKey)) continue;
    seen.add(rewardKey);
    if ((await xpLedger.where('awardKey').equals(rewardKey).count()) > 0) continue;
    const award = buildAward(
      {
        id: crypto.randomUUID(),
        rewardKey,
        module: 'training',
        activityRefId: session.planId,
        sourceRef: session.id,
        localDate: safeLocalDate([session.endedAtUtc, session.startedAtUtc, nowUtc], timeZoneId),
        xpAmount: TRAINING_COMPLETED_XP,
        ruleId: XP_RULES_VERSION,
        createdAtUtc: nowUtc,
      },
      [],
    );
    if (award) awards.push(award);
  }
  if (awards.length > 0) await xpLedger.bulkAdd(awards);
  return awards.length;
}

/**
 * Primeira data válida da lista. Um registro antigo com data corrompida não pode
 * abortar o `upgrade` (o app deixaria de abrir); nesse caso vale a data de `nowUtc`.
 */
function safeLocalDate(candidates: readonly (string | undefined)[], timeZoneId: string): string {
  for (const utc of candidates) {
    if (utc === undefined) continue;
    try {
      return utcToLocalDate(utc as IsoUtc, timeZoneId);
    } catch {
      // data inválida: tenta a próxima
    }
  }
  throw new Error('Nenhuma data válida para o XP retroativo.');
}
