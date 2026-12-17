import Dexie, { type EntityTable } from 'dexie';
import type { IsoUtc, RecurrencePlan, TimeZoneId } from '../domain/types';
import type { WaterLog, WaterSettings } from '../domain/water';
import type { MedicationLog, MedicationPlan } from '../domain/medication';
import type {
  ExerciseDefinition,
  RestTimer,
  SetLog,
  TrainingPlan,
  TrainingQueueState,
  WorkoutSession,
} from '../domain/training/types';
import type { DietGoals, Food, MealItem, MealRecord, MealTemplate } from '../domain/nutrition';
import type { FocusPlan, FocusSession } from '../domain/focus';
import type { CycleEntry } from '../domain/cycle';
import type { ConsentRecord } from '../domain/consent';
import type { XpEntry } from '../domain/xp';
import type { EnergyProfile, WeightLog } from '../domain/energy';
import type { MealDayStatus, MealSchedule } from '../domain/meal-schedule';
import type { SetupStatus } from '../domain/setup';
import type { WeighInPrompt } from '../domain/post-workout';
import type { EvolutionPart } from '../domain/evolution';
import type { TrainingCarryover } from '../domain/training/types';
import type { RestClock } from '../domain/training/rest';
import { backfillTrainingXp } from './xp-backfill';

/**
 * Banco local (IndexedDB via Dexie). Este arquivo é o CONTRATO de
 * armazenamento: tabelas, chaves e índices. Mudou o schema? Crie
 * `this.version(N + 1)` com upgrade — nunca edite uma versão já publicada.
 */

/** Campo de texto cifrado com AES-256-GCM pela chave local não exportável. */
export interface EncryptedField {
  ivB64: string;
  ciphertextB64: string;
}

export interface ProfileRecord {
  id: 'singleton';
  /** Única informação etária guardada (H2): sem data de nascimento. */
  adultConfirmedAt: IsoUtc;
  adultNoticeVersion: string;
  timeZoneId: TimeZoneId;
  /** Mostrar nome do medicamento no Calendário/alarme (padrão false). */
  showReminderDetails: boolean;
  /** Módulo Ciclo ligado (H12). Ausente = desligado. */
  cycleEnabled?: boolean;
  /** Balanço energético estimado ligado (H15). Ausente = desligado. */
  energyEnabled?: boolean;
  lastIcsExportFingerprint?: string;
  lastBackupAtUtc?: IsoUtc;
  // ---- corte 3: preferências opcionais (ausente = padrão; sem migração, como D15) ----
  /** H17: 'pending' só em instalação nova (gravado ao passar do portão 18+). */
  setupStatus?: SetupStatus;
  /** H17: o cartão "Complete suas medidas" foi dispensado em Hoje. */
  measuresCardDismissedAt?: IsoUtc;
  /** H24: pergunta de pesagem no fim do treino (padrão 'every_workout'). */
  weighInPrompt?: WeighInPrompt;
  /** H23: contador de dias seguidos (padrão desligado). */
  streakEnabled?: boolean;
  /** H21/H22: notificação do dia. */
  dayNotification?: DayNotificationPrefs;
  /** H25: partes da Evolução escondidas pela pessoa. */
  evolutionHidden?: EvolutionPart[];
}

/** Preferências da notificação do dia (H21/H22). */
export interface DayNotificationPrefs {
  enabled: boolean;
  /** Os dois botões de quantidade (Android: no máximo 2). */
  amountsMl: [number, number];
  /** "Esconder detalhes na tela bloqueada" (padrão true): o texto vira só "Rotina". */
  hideDetails: boolean;
}

export interface KeyRecord {
  id: 'field-key';
  /** CryptoKey não exportável (IndexedDB guarda CryptoKey por structured clone). */
  key: CryptoKey;
}

export type WaterSettingsRecord = WaterSettings & { id: 'singleton' };

/** Nome e instrução vão cifrados; o resto fica em claro para indexar/consultar. */
export type MedicationPlanRecord = Omit<MedicationPlan, 'name' | 'instructions'> & {
  nameEnc: EncryptedField;
  instructionsEnc: EncryptedField;
};

export type MedicationLogRecord = Omit<MedicationLog, 'nameSnapshot' | 'instructionsSnapshot'> & {
  nameSnapshotEnc: EncryptedField;
  instructionsSnapshotEnc: EncryptedField;
};

export type RestTimerRecord = RestTimer & {
  id: string;
  sessionId: string;
  status: 'running' | 'completed' | 'canceled';
  /** Corte 3 (H20): série que originou o descanso (`finishRest` grava o resumo nela). */
  setLogId?: string;
  /** Corte 3 (H20): relógio com pausas e acréscimos; `startedAtUtc`/`endsAtUtc` seguem coerentes. */
  clock?: RestClock;
};

// ---- corte 2 (version 2) --------------------------------------------------

/**
 * Sessão de Foco com o marcador da sessão aberta. `openSlot = 'open'` só enquanto
 * `active`/`paused`; o índice único `&openSlot` garante UM cronômetro aberto
 * (o IndexedDB não indexa registros sem o campo — é o "índice parcial" do plano).
 */
export type FocusSessionRecord = FocusSession & { openSlot?: 'open' };

/** Ciclo: tudo cifrado num único blob; só id e criação ficam em claro. */
export interface CycleEntryRecord {
  id: string;
  createdAtUtc: CycleEntry['createdAtUtc'];
  /** JSON de `Omit<CycleEntry, 'id' | 'createdAtUtc'>`, cifrado. */
  payloadEnc: EncryptedField;
}

/** Peso cifrado; datas em claro para ordenar e montar o gráfico. */
export type WeightLogRecord = Omit<WeightLog, 'weightGrams'> & { weightGramsEnc: EncryptedField };

/** Medidas pessoais cifradas; `effectiveFrom` em claro para achar o perfil vigente. */
export interface EnergyProfileRecord {
  id: string;
  effectiveFrom: EnergyProfile['effectiveFrom'];
  createdAtUtc: EnergyProfile['createdAtUtc'];
  /** JSON de `Omit<EnergyProfile, 'id' | 'effectiveFrom' | 'createdAtUtc'>`, cifrado. */
  payloadEnc: EncryptedField;
}

/**
 * Marca explícita de "dia de alimentação completo" (D-E3): só dias marcados
 * entram na calibração do gasto. Silêncio não é fato.
 */
export interface NutritionDayRecord {
  /** Data local AAAA-MM-DD (chave primária: um registro por dia). */
  localDate: string;
  complete: boolean;
  markedAtUtc: string;
}

// ---- corte 3 (version 3) --------------------------------------------------

/**
 * Preferências por alimento (H16): recentes primeiro e o peso da medida ajustado
 * pela pessoa ("o meu ovo tem 60 g"). `foodRef` = `taco:<id>` ou o id de um alimento próprio.
 */
export interface FoodPrefRecord {
  foodRef: string;
  /** Último uso numa refeição; ausente = só o peso da medida foi ajustado (não conta como recente). */
  lastUsedAtUtc?: IsoUtc;
  /** Quantas vezes entrou numa refeição (0 = só ajustado). */
  useCount: number;
  /** Última medida escolhida (vira a padrão da próxima vez). */
  lastMeasureId?: string;
  /** Peso em gramas de UMA medida, por id da medida. */
  measureGramsOverride?: Record<string, number>;
}

export type MealScheduleRecord = MealSchedule;
export type MealDayStatusRecord = MealDayStatus;
export type TrainingCarryoverRecord = TrainingCarryover;

/**
 * Schema da `version(3)` (corte 3): só tabelas novas, sem `upgrade` — os campos
 * novos das tabelas antigas são opcionais. Verificado no andaime com fake-indexeddb
 * (v2 → v3 mantém os dados; o índice único composto rejeita o segundo estado do mesmo dia).
 * `&[scheduleId+localDate]`: um estado por refeição por dia (duplo toque não duplica).
 */
export const SCHEMA_V3 = {
  foodPrefs: 'foodRef, lastUsedAtUtc',
  mealSchedules: 'id, recurrencePlanId, archivedAt',
  mealDayStatus: 'id, &[scheduleId+localDate], localDate',
  trainingCarryovers: 'id, [planId+cycleStartAdvance], fromSessionId, status',
} as const;

export class RotinaDB extends Dexie {
  profile!: EntityTable<ProfileRecord, 'id'>;
  keys!: EntityTable<KeyRecord, 'id'>;
  recurrencePlans!: EntityTable<RecurrencePlan, 'id'>;
  waterSettings!: EntityTable<WaterSettingsRecord, 'id'>;
  waterLogs!: EntityTable<WaterLog, 'id'>;
  medicationPlans!: EntityTable<MedicationPlanRecord, 'id'>;
  medicationLogs!: EntityTable<MedicationLogRecord, 'id'>;
  exercises!: EntityTable<ExerciseDefinition, 'id'>;
  trainingPlans!: EntityTable<TrainingPlan, 'id'>;
  trainingQueue!: EntityTable<TrainingQueueState, 'planId'>;
  workoutSessions!: EntityTable<WorkoutSession, 'id'>;
  setLogs!: EntityTable<SetLog, 'id'>;
  restTimers!: EntityTable<RestTimerRecord, 'id'>;
  // corte 2
  foods!: EntityTable<Food, 'id'>;
  mealRecords!: EntityTable<MealRecord, 'id'>;
  mealItems!: EntityTable<MealItem, 'id'>;
  mealTemplates!: EntityTable<MealTemplate, 'id'>;
  dietGoals!: EntityTable<DietGoals, 'id'>;
  focusPlans!: EntityTable<FocusPlan, 'id'>;
  focusSessions!: EntityTable<FocusSessionRecord, 'id'>;
  cycleEntries!: EntityTable<CycleEntryRecord, 'id'>;
  consentRecords!: EntityTable<ConsentRecord, 'id'>;
  xpLedger!: EntityTable<XpEntry, 'id'>;
  weightLogs!: EntityTable<WeightLogRecord, 'id'>;
  energyProfiles!: EntityTable<EnergyProfileRecord, 'id'>;
  nutritionDays!: EntityTable<NutritionDayRecord, 'localDate'>;
  // corte 3
  foodPrefs!: EntityTable<FoodPrefRecord, 'foodRef'>;
  mealSchedules!: EntityTable<MealScheduleRecord, 'id'>;
  mealDayStatus!: EntityTable<MealDayStatusRecord, 'id'>;
  trainingCarryovers!: EntityTable<TrainingCarryoverRecord, 'id'>;

  constructor(name = 'rotina-saudavel') {
    super(name);
    // Sintaxe Dexie: 1º campo = chave primária; '&' = índice único; '[a+b]' = índice composto.
    // Índices únicos em occurrenceKey impedem o "duplo toque" registrar duas vezes.
    this.version(1).stores({
      profile: 'id',
      keys: 'id',
      recurrencePlans: 'id, moduleType',
      waterSettings: 'id',
      waterLogs: 'id, occurredAtUtc, &occurrenceKey',
      medicationPlans: 'id, recurrencePlanId, archivedAt',
      medicationLogs: 'id, medicationPlanId, &occurrenceKey, recordedAtUtc',
      exercises: 'id, name, archivedAt',
      trainingPlans: 'id, isActive',
      trainingQueue: 'planId',
      workoutSessions: 'id, planId, occurrenceKey, status, startedAtUtc',
      setLogs: 'id, sessionId, exerciseId, [exerciseId+loggedAtUtc]',
      restTimers: 'id, sessionId, status',
    });
    // Corte 2: só tabelas novas (as da versão 1 continuam como estão).
    // `&awardKey` / `&reversesId` / `&openSlot` são únicos só quando o campo existe.
    this.version(2)
      .stores({
        foods: 'id, name, archivedAt',
        mealRecords: 'id, localDate, occurredAtUtc',
        mealItems: 'id, mealRecordId',
        mealTemplates: 'id, archivedAt',
        dietGoals: 'id',
        focusPlans: 'id, archivedAt',
        focusSessions: 'id, planId, status, localDate, startedAtUtc, &openSlot',
        cycleEntries: 'id, createdAtUtc',
        consentRecords: 'id, scope, grantedAtUtc',
        xpLedger: 'id, rewardKey, &awardKey, &reversesId, module, localDate, [module+activityRefId+localDate]',
        weightLogs: 'id, localDate, recordedAtUtc',
        energyProfiles: 'id, effectiveFrom',
        nutritionDays: 'localDate',
      })
      // Roda só em quem já tinha a versão 1 (banco novo nasce direto na 2).
      // XP retroativo dos treinos concluídos; idempotente pela `awardKey`.
      .upgrade(async (tx) => {
        await backfillTrainingXp(tx.table('workoutSessions'), tx.table('xpLedger'), new Date().toISOString());
      });
    // Corte 3: só tabelas novas, sem upgrade (os campos novos das tabelas antigas
    // são opcionais; nada a converter). Decisão D3-1.
    this.version(3).stores(SCHEMA_V3);
  }
}

/**
 * Tabelas do backup do corte 1. Um backup antigo tem exatamente estas; a
 * importação exige estas e aceita as do corte 2 ausentes (ficam vazias).
 */
export const BACKUP_V1_TABLES = [
  'profile',
  'recurrencePlans',
  'waterSettings',
  'waterLogs',
  'medicationPlans',
  'medicationLogs',
  'exercises',
  'trainingPlans',
  'trainingQueue',
  'workoutSessions',
  'setLogs',
  'restTimers',
] as const;

/**
 * Tabelas que entram no backup e na exclusão total (a chave local não entra).
 * As do corte 2 vêm DEPOIS de `restTimers` (um teste antigo injeta falha nela
 * contando que as anteriores já foram gravadas).
 */
/** Tabelas novas do corte 2 (todas opcionais na importação). */
export const CUT2_TABLES = [
  'foods',
  'mealRecords',
  'mealItems',
  'mealTemplates',
  'dietGoals',
  'focusPlans',
  'focusSessions',
  'cycleEntries',
  'consentRecords',
  'xpLedger',
  'weightLogs',
  'energyProfiles',
  'nutritionDays',
] as const;

export const USER_DATA_TABLES = [...BACKUP_V1_TABLES, ...CUT2_TABLES] as const;

export type UserDataTable = (typeof USER_DATA_TABLES)[number];

/**
 * Tabelas novas do corte 3. NÃO entram em `USER_DATA_TABLES`: testes antigos
 * fixam o conjunto exato do payload do backup (D3-10 do plano do corte 3).
 * O backup as escreve só quando têm registros e a importação aceita a ausência.
 */
export const CUT3_TABLES = ['foodPrefs', 'mealSchedules', 'mealDayStatus', 'trainingCarryovers'] as const;

/** Todas as tabelas de dados da pessoa (backup e "apagar tudo" usam esta). */
export const ALL_DATA_TABLES = [...USER_DATA_TABLES, ...CUT3_TABLES] as const;

export type DataTable = (typeof ALL_DATA_TABLES)[number];
