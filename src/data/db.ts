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
  }
}

/** Tabelas que entram no backup e na exclusão total (a chave local não entra). */
export const USER_DATA_TABLES = [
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

export type UserDataTable = (typeof USER_DATA_TABLES)[number];
