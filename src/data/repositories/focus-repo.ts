import type { FocusSessionRecord, RotinaDB } from '../db';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import {
  completeFocusSession,
  discardFocusSession,
  pauseFocusSession,
  resolveExpiredSession,
  resumeFocusSession,
  reviseFocusPlan,
  startFocusSession,
  validateFocusPlan,
  weeklyFocusSummary,
  type ExpiredChoice,
  type FocusPlan,
  type FocusSession,
  type FocusWeekSummary,
} from '../../domain/focus';
import { weekDates } from '../../domain/week';
import { XP_RULES_VERSION, focusEligibleSeconds, focusRewardKey, focusXpDelta } from '../../domain/xp';
import type { XpRepository } from './xp-repo';

/** Chave do award de recomposição lançado ao excluir a sessão `deletedId`. */
export function focusRecalcKey(deletedId: string): string {
  return `focus:recalc:${deletedId}`;
}

/**
 * Entrada de `savePlan`: sem `id` cria (revisão 1); com `id` existente edita (revisão + 1).
 * `archivedAt` e `createdAtUtc` não fazem parte da entrada: na edição valem sempre os
 * do plano gravado (arquivar é só por `archivePlan`).
 */
export type FocusPlanInput = Omit<FocusPlan, 'id' | 'revision' | 'createdAtUtc' | 'updatedAtUtc' | 'archivedAt'> & {
  id?: string;
};

function isOpenStatus(status: FocusSession['status']): boolean {
  return status === 'active' || status === 'paused';
}

/** Sessão de domínio → registro: `openSlot = 'open'` só enquanto ativa/pausada. */
function toRecord(session: FocusSession): FocusSessionRecord {
  return isOpenStatus(session.status) ? { ...session, openSlot: 'open' } : { ...session };
}

/** Registro → sessão de domínio (sem o marcador de persistência). */
function toSession(record: FocusSessionRecord): FocusSession {
  const { openSlot: _openSlot, ...session } = record;
  return session;
}

function assertValid(plan: FocusPlan): void {
  const validation = validateFocusPlan(plan);
  if (!validation.ok) throw new Error(`Plano de foco inválido: ${validation.errors.join(' ')}`);
}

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
  async listPlans(includeArchived = false): Promise<FocusPlan[]> {
    const plans = await this.db.focusPlans.toArray();
    return includeArchived ? plans : plans.filter((p) => p.archivedAt === undefined);
  }

  async savePlan(plan: FocusPlanInput, nowUtc: IsoUtc): Promise<FocusPlan> {
    const { db } = this;
    // Campos fora do contrato que cheguem por cast/JS são descartados.
    const { id, archivedAt: _archivedAt, createdAtUtc: _createdAtUtc, ...fields } = plan as FocusPlanInput &
      Partial<Pick<FocusPlan, 'archivedAt' | 'createdAtUtc'>>;
    const newId = crypto.randomUUID();
    return db.transaction('rw', db.focusPlans, async () => {
      let next: FocusPlan;
      if (id === undefined) {
        next = { ...fields, name: fields.name.trim(), id: newId, revision: 1, createdAtUtc: nowUtc, updatedAtUtc: nowUtc };
      } else {
        const existing = await db.focusPlans.get(id);
        if (!existing) throw new Error('Plano de foco não encontrado.');
        // A meta semanal omitida na edição deixa de valer; o arquivamento é preservado.
        const { weeklyTargetSeconds: _meta, ...base } = existing;
        next = reviseFocusPlan(base, { ...fields, name: fields.name.trim() }, nowUtc);
        if (existing.archivedAt === undefined) delete next.archivedAt;
        else next.archivedAt = existing.archivedAt;
        next.createdAtUtc = existing.createdAtUtc;
      }
      assertValid(next);
      await db.focusPlans.put(next);
      return next;
    });
  }

  async archivePlan(planId: string, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.focusPlans, async () => {
      const plan = await db.focusPlans.get(planId);
      if (!plan) throw new Error('Plano de foco não encontrado.');
      if (plan.archivedAt !== undefined) return;
      await db.focusPlans.update(planId, { archivedAt: nowUtc, updatedAtUtc: nowUtc });
    });
  }

  async getOpenSession(): Promise<FocusSession | undefined> {
    const record = await this.db.focusSessions.where('openSlot').equals('open').first();
    return record ? toSession(record) : undefined;
  }

  /** Lança erro se já existe sessão ativa ou pausada. */
  async start(planId: string, nowUtc: IsoUtc, timeZoneId: TimeZoneId): Promise<FocusSession> {
    const { db } = this;
    const id = crypto.randomUUID();
    return db.transaction('rw', db.focusPlans, db.focusSessions, async () => {
      const plan = await db.focusPlans.get(planId);
      if (!plan) throw new Error('Plano de foco não encontrado.');
      if (plan.archivedAt !== undefined) throw new Error('Não é possível iniciar um plano arquivado.');
      if ((await db.focusSessions.where('openSlot').equals('open').count()) > 0) {
        throw new Error('Já existe um cronômetro de foco aberto.');
      }
      const session = startFocusSession(plan, id, nowUtc, timeZoneId);
      // `add` com `&openSlot`: se outra aba gravou no meio tempo, o índice único recusa.
      await db.focusSessions.add(toRecord(session));
      return session;
    });
  }

  async pause(sessionId: string, nowUtc: IsoUtc): Promise<FocusSession> {
    return this.transition(sessionId, (s) => pauseFocusSession(s, nowUtc), nowUtc);
  }

  async resume(sessionId: string, nowUtc: IsoUtc): Promise<FocusSession> {
    return this.transition(sessionId, (s) => resumeFocusSession(s, nowUtc), nowUtc);
  }

  async finish(sessionId: string, nowUtc: IsoUtc): Promise<FocusSession> {
    return this.transition(sessionId, (s) => completeFocusSession(s, nowUtc), nowUtc);
  }

  /** Só para sessão vencida (`needsExpiredConfirmation`); o domínio recusa as demais. */
  async resolveExpired(sessionId: string, choice: ExpiredChoice, nowUtc: IsoUtc): Promise<FocusSession> {
    return this.transition(sessionId, (s) => resolveExpiredSession(s, choice, nowUtc), nowUtc);
  }

  async discard(sessionId: string, nowUtc: IsoUtc): Promise<FocusSession> {
    return this.transition(sessionId, (s) => discardFocusSession(s, nowUtc), nowUtc);
  }

  /**
   * Apaga a sessão em qualquer estado (apagar a ativa/pausada libera o cronômetro)
   * e recompõe o XP do plano no dia (H13), tudo na mesma transação:
   * 1. estorna só o award da sessão excluída (se houver) e apaga a sessão;
   * 2. calcula o líquido devido T sobre as sessões concluídas restantes do plano
   *    no dia e o líquido lançado N;
   * 3. T > N ⇒ award `focus:recalc:<id>` de T − N;
   * 4. T < N ⇒ estorna todos os awards ainda vivos do plano no dia e, se T > 0,
   *    lança `focus:recalc:<id>` de T.
   */
  async deleteSession(sessionId: string, nowUtc: IsoUtc): Promise<void> {
    const { db } = this;
    await db.transaction('rw', db.focusSessions, db.xpLedger, async () => {
      const session = await db.focusSessions.get(sessionId);
      if (!session) return;
      const rewardKey = focusRewardKey(sessionId);
      const award = await db.xpLedger.where('awardKey').equals(rewardKey).first();
      if (award?.sourceRef === sessionId) await this.xp.reverse(rewardKey, nowUtc);
      await db.focusSessions.delete(sessionId);
      await this.recalcDay(session.planId, session.localDate, sessionId, nowUtc);
    });
  }
  /** Sessões cujo dia local está em `[from, to]` (inclusive). */
  async sessionsBetween(from: LocalDate, to: LocalDate): Promise<FocusSession[]> {
    const records = await this.db.focusSessions.where('localDate').between(from, to, true, true).toArray();
    return records.map(toSession);
  }

  /**
   * Total válido da semana (segunda a domingo) de `weekOf`, por plano não arquivado
   * e também por plano arquivado que tenha sessão concluída na semana (arquivar não
   * apaga o histórico, H11).
   */
  async weekSummary(weekOf: LocalDate): Promise<FocusWeekSummary[]> {
    const { db } = this;
    const week = weekDates(weekOf);
    const [first, last] = [week[0], week[week.length - 1]];
    return db.transaction('r', db.focusPlans, db.focusSessions, async () => {
      const sessions = first && last ? await this.sessionsBetween(first, last) : [];
      const withSessions = new Set(sessions.filter((s) => s.status === 'completed').map((s) => s.planId));
      const plans = (await this.listPlans(true)).filter((p) => p.archivedAt === undefined || withSessions.has(p.id));
      return weeklyFocusSummary(plans, sessions, weekOf);
    });
  }

  /**
   * Lê a sessão, aplica a transição do domínio e grava — e, se ela terminou
   * concluída, lança o XP — tudo numa transação: se o ledger falhar, a sessão
   * continua como estava.
   */
  private async transition(
    sessionId: string,
    apply: (session: FocusSession) => FocusSession,
    nowUtc: IsoUtc,
  ): Promise<FocusSession> {
    const { db } = this;
    return db.transaction('rw', db.focusSessions, db.xpLedger, async () => {
      const record = await db.focusSessions.get(sessionId);
      if (!record) throw new Error('Sessão de foco não encontrada.');
      const next = apply(toSession(record));
      // `put` substitui o registro inteiro: sem `openSlot` quando fechada.
      await db.focusSessions.put(toRecord(next));
      if (next.status === 'completed') await this.awardFor(next, nowUtc);
      return next;
    });
  }

  /** XP devido do plano no dia: `min(12, floor(Σ elegíveis / 300))` das concluídas. */
  private async dueFor(planId: string, localDate: LocalDate): Promise<number> {
    const sameDay = await this.db.focusSessions
      .where('localDate')
      .equals(localDate)
      .filter((s) => s.planId === planId && s.status === 'completed')
      .toArray();
    const eligible = sameDay.map((s) => focusEligibleSeconds(s.validSeconds ?? 0, s.targetDurationSecondsSnapshot));
    return focusXpDelta(eligible, 0);
  }

  /** Passos 2–4 de `deleteSession`; chamado dentro da transação dela. */
  private async recalcDay(planId: string, localDate: LocalDate, deletedId: string, nowUtc: IsoUtc): Promise<void> {
    const due = await this.dueFor(planId, localDate);
    const net = await this.xp.netFor('focus', planId, localDate);
    if (due === net) return;
    let amount = due - net;
    if (due < net) {
      const entries = await this.db.xpLedger
        .where('[module+activityRefId+localDate]')
        .equals(['focus', planId, localDate])
        .toArray();
      const reversed = new Set(entries.filter((e) => e.entryType === 'reversal').map((e) => e.reversesId));
      for (const e of entries) {
        if (e.entryType === 'award' && !reversed.has(e.id)) await this.xp.reverse(e.rewardKey, nowUtc);
      }
      amount = due;
    }
    if (amount <= 0) return;
    const recalc = await this.xp.award(
      {
        rewardKey: focusRecalcKey(deletedId),
        module: 'focus',
        activityRefId: planId,
        sourceRef: deletedId,
        localDate,
        xpAmount: amount,
        ruleId: XP_RULES_VERSION,
      },
      nowUtc,
    );
    // Sem o award o líquido ficaria errado: lança para a transação desfazer tudo.
    if (!recalc) throw new Error(`XP do Foco não lançado: chave ${focusRecalcKey(deletedId)} já usada.`);
  }

  /**
   * Teto diário por atividade: `focusXpDelta` sobre as sessões concluídas do
   * plano no dia (cada uma limitada à própria duração-alvo) − líquido já lançado.
   * Chamado dentro da transação de `transition`.
   */
  private async awardFor(session: FocusSession, nowUtc: IsoUtc): Promise<void> {
    const due = await this.dueFor(session.planId, session.localDate);
    const net = await this.xp.netFor('focus', session.planId, session.localDate);
    const delta = Math.max(0, due - net);
    if (delta === 0) return;
    const award = await this.xp.award(
      {
        rewardKey: focusRewardKey(session.id),
        module: 'focus',
        activityRefId: session.planId,
        sourceRef: session.id,
        localDate: session.localDate,
        xpAmount: delta,
        ruleId: XP_RULES_VERSION,
      },
      nowUtc,
    );
    // Sem o award o líquido ficaria errado: lança para a transação desfazer tudo.
    if (!award) throw new Error(`XP do Foco não lançado: chave ${focusRewardKey(session.id)} já usada.`);
  }
}
