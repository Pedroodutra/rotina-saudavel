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

export type RestTimerRecord = RestTimer & { id: string; sessionId: string; status: 'running' | 'completed' | 'canceled' };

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
