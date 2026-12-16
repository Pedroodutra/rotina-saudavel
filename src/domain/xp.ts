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

export function trainingRewardKey(_occurrenceKey: string): string {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

export function focusRewardKey(_sessionId: string): string {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/** Monta um award; devolve `null` se já existe award com a mesma `rewardKey` ou se `xpAmount <= 0`. */
export function buildAward(
  _input: Omit<XpEntry, 'entryType' | 'awardKey' | 'reversesId'>,
  _existing: readonly XpEntry[],
): XpEntry | null {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/** Estorno integral do award; `null` se ele já foi estornado. */
export function buildReversal(_award: XpEntry, _id: string, _nowUtc: IsoUtc, _existing: readonly XpEntry[]): XpEntry | null {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/** Segundos que contam para XP numa sessão: no máximo a duração-alvo do snapshot. */
export function focusEligibleSeconds(_validSeconds: number, _targetSecondsSnapshot: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/**
 * XP a creditar para a nova sessão de foco:
 * `min(12, floor(Σ elegíveis do dia / 300)) − XP líquido já lançado` (nunca negativo).
 */
export function focusXpDelta(_dayEligibleSeconds: readonly number[], _netAlreadyAwarded: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

export function totalXp(_entries: readonly XpEntry[]): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/** `floor(100 × (n − 1)^1,5)`; nível 1 = 0 XP. */
export function levelThreshold(_level: number): number {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

export function levelProgress(_totalXp: number): LevelProgress {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}

/** % semanal de planos cumpridos (treinos planejados + metas de foco), sem contar descanso. `null` se nada foi planejado. */
export function weeklyAdherencePercent(_input: WeeklyAdherenceInput): number | null {
  throw new Error('não implementado'); // SCAFFOLD: substituir em T-103
}
