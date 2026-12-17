import type { IsoUtc, LocalDate } from './types';

/**
 * XP e níveis (H13, seção 5 do plano). O `xp_ledger` é um livro-razão que só
 * cresce: `award` positivo e `reversal` negativo. Nunca se edita nem se apaga um
 * lançamento (exceto quando o módulo inteiro é excluído, H9/H13).
 */

/** Versão das regras: mudar valores cria uma regra nova, sem reescrever o passado. */
export const XP_RULES_VERSION = 'xp-rules@1';
export const TRAINING_COMPLETED_XP = 40;
export const FOCUS_BLOCK_SECONDS = 300;
export const FOCUS_DAILY_CAP_XP = 12;

export type XpModule = 'training' | 'focus';
export type XpEntryType = 'award' | 'reversal';

export interface XpEntry {
  id: string;
  /** Chave da recompensa lógica: `training:occ:<occurrenceKey>` ou `focus:session:<id>`. */
  rewardKey: string;
  entryType: XpEntryType;
  /**
   * Igual a `rewardKey` SÓ em `award` (ausente em `reversal`). Índice único no
   * Dexie: imita o `UNIQUE (reward_key) WHERE entry_type = 'award'` do plano.
   */
  awardKey?: string;
  /** Só em `reversal`: id do award estornado. Índice único = um estorno por award. */
  reversesId?: string;
  module: XpModule;
  /** Plano de treino ou de foco (base do teto diário do Foco). */
  activityRefId: string;
  /** Sessão (treino ou foco) que gerou o lançamento. */
  sourceRef: string;
  localDate: LocalDate;
  /** > 0 em award, < 0 em reversal (o estorno é exatamente −award). */
  xpAmount: number;
  ruleId: string;
  createdAtUtc: IsoUtc;
}

export interface LevelProgress {
  level: number;
  totalXp: number;
  /** XP acumulado em que o nível atual começa. */
  currentThreshold: number;
  /** XP acumulado do próximo nível. */
  nextThreshold: number;
  /** 0–1, para a barra de progresso. */
  progress: number;
}

export interface WeeklyAdherenceInput {
  plannedTrainings: number;
  completedTrainings: number;
  focusGoals: ReadonlyArray<{ weeklyTargetSeconds: number; validSeconds: number }>;
}

export function trainingRewardKey(occurrenceKey: string): string {
  return `training:occ:${occurrenceKey}`;
}

export function focusRewardKey(sessionId: string): string {
  return `focus:session:${sessionId}`;
}

/** Monta um award; devolve `null` se já existe award com a mesma `rewardKey` ou se `xpAmount <= 0`. */
export function buildAward(
  input: Omit<XpEntry, 'entryType' | 'awardKey' | 'reversesId'>,
  existing: readonly XpEntry[],
): XpEntry | null {
  if (!(input.xpAmount > 0)) return null;
  const duplicate = existing.some((e) => e.entryType === 'award' && e.rewardKey === input.rewardKey);
  if (duplicate) return null;
  return { ...input, entryType: 'award', awardKey: input.rewardKey };
}

/** Estorno integral do award; `null` se ele já foi estornado. */
export function buildReversal(award: XpEntry, id: string, nowUtc: IsoUtc, existing: readonly XpEntry[]): XpEntry | null {
  if (award.entryType !== 'award') return null;
  const alreadyReversed = existing.some((e) => e.entryType === 'reversal' && e.reversesId === award.id);
  if (alreadyReversed) return null;
  return {
    id,
    rewardKey: award.rewardKey,
    entryType: 'reversal',
    reversesId: award.id,
    module: award.module,
    activityRefId: award.activityRefId,
    sourceRef: award.sourceRef,
    localDate: award.localDate,
    xpAmount: -award.xpAmount,
    ruleId: award.ruleId,
    createdAtUtc: nowUtc,
  };
}

/** Segundos que contam para XP numa sessão: no máximo a duração-alvo do snapshot. */
export function focusEligibleSeconds(validSeconds: number, targetSecondsSnapshot: number): number {
  return Math.max(0, Math.min(validSeconds, targetSecondsSnapshot));
}

/**
 * XP a creditar para a nova sessão de foco:
 * `min(12, floor(Σ elegíveis do dia / 300)) − XP líquido já lançado` (nunca negativo).
 */
export function focusXpDelta(dayEligibleSeconds: readonly number[], netAlreadyAwarded: number): number {
  const daySeconds = dayEligibleSeconds.reduce((sum, s) => sum + Math.max(0, s), 0);
  const dayXp = Math.min(FOCUS_DAILY_CAP_XP, Math.floor(daySeconds / FOCUS_BLOCK_SECONDS));
  return Math.max(0, dayXp - netAlreadyAwarded);
}

export function totalXp(entries: readonly XpEntry[]): number {
  return entries.reduce((sum, e) => sum + e.xpAmount, 0);
}

/** Raiz quadrada inteira exata (piso), sem erro de ponto flutuante. */
function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let x = BigInt(Math.floor(Math.sqrt(Number(value))));
  while (x * x > value) x -= 1n;
  while ((x + 1n) * (x + 1n) <= value) x += 1n;
  return x;
}

/**
 * `floor(100 × (n − 1)^1,5)`; nível 1 = 0 XP.
 * Calculado como `isqrt(10⁴ × (n − 1)³)` em inteiros, para que os limiares sejam exatos.
 */
export function levelThreshold(level: number): number {
  const k = BigInt(Math.max(0, Math.floor(level) - 1));
  return Number(isqrt(10_000n * k * k * k));
}

export function levelProgress(totalXp: number): LevelProgress {
  const xp = Math.max(0, totalXp);
  let level = 1;
  while (levelThreshold(level + 1) <= xp) level += 1;
  const currentThreshold = levelThreshold(level);
  const nextThreshold = levelThreshold(level + 1);
  const progress = (xp - currentThreshold) / (nextThreshold - currentThreshold);
  return { level, totalXp, currentThreshold, nextThreshold, progress };
}

/**
 * % semanal de planos cumpridos (treinos planejados + metas de foco), sem contar descanso.
 * Meta de foco 0 (ou menor) conta como "sem meta" e fica fora da conta. Arredonda para
 * baixo (199/200 ⇒ 99), em inteiros para evitar erro de ponto flutuante. `null` se nada foi planejado.
 */
export function weeklyAdherencePercent(input: WeeklyAdherenceInput): number | null {
  const planned = Math.max(0, input.plannedTrainings);
  const completed = Math.min(planned, Math.max(0, input.completedTrainings));
  const goals = input.focusGoals.filter((g) => g.weeklyTargetSeconds > 0);
  const focusMet = goals.filter((g) => g.validSeconds >= g.weeklyTargetSeconds).length;
  const total = planned + goals.length;
  if (total === 0) return null;
  return Math.floor(((completed + focusMet) * 100) / total);
}
