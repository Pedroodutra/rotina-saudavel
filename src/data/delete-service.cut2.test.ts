import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CUT2_TABLES, RotinaDB, USER_DATA_TABLES, type UserDataTable } from './db';
import { FieldCipher } from './field-cipher';
import { sealJson } from './sealed';
import { DeleteService } from './delete-service';
import { ConsentRepository } from './repositories/consent-repo';
import { CycleRepository } from './repositories/cycle-repo';
import { EnergyRepository } from './repositories/energy-repo';
import type { DataModule } from '../domain/types';
import { CYCLE_CONSENT_VERSION } from '../domain/cycle';
import { ENERGY_CONSENT_VERSION } from '../domain/energy';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, focusRewardKey, trainingRewardKey, type XpEntry } from '../domain/xp';

/**
 * T-109 (D11): exclusão por módulo do corte 2.
 * Contrato: `DeleteService.deleteModule(module: DataModule)` (hoje aceita só `ModuleType`).
 *  - `nutrition`: foods, mealRecords, mealItems, mealTemplates, dietGoals, nutritionDays;
 *  - `focus`: focusPlans, focusSessions e `xpLedger where module = 'focus'`;
 *  - `training`: tabelas do corte 1 e `xpLedger where module = 'training'`;
 *  - `cycle`: cycleEntries, consentimentos `cycle` e `profile.cycleEnabled = false`;
 *  - `energy`: weightLogs, energyProfiles, consentimentos `energy` e `profile.energyEnabled = false`.
 * Tudo numa única transação por chamada.
 */

const SP = 'America/Sao_Paulo';
const AGORA = '2026-12-16T12:00:00.000Z';

let db: RotinaDB;
let cipher: FieldCipher;
let service: DeleteService;

/** `deleteModule` com o tipo novo (`DataModule`), via cast até o T-109 alargar a assinatura. */
function excluir(module: DataModule): Promise<void> {
  const deleteModule = service.deleteModule.bind(service) as (m: DataModule) => Promise<void>;
  return deleteModule(module);
}

beforeEach(async () => {
  db = new RotinaDB(`teste-exclusao-c2-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  service = new DeleteService(db);
  await semear();
});

afterEach(async () => {
  await db.delete();
});

function xp(id: string, module: 'training' | 'focus', rewardKey: string, activityRefId: string, sourceRef: string): XpEntry {
  return { id, rewardKey, awardKey: rewardKey, entryType: 'award', module, activityRefId, sourceRef, localDate: '2026-12-16', xpAmount: module === 'training' ? TRAINING_COMPLETED_XP : 5, ruleId: XP_RULES_VERSION, createdAtUtc: AGORA };
}

/** Um registro em cada tabela (corte 1 e corte 2), os dois módulos opcionais ligados. */
async function semear(): Promise<void> {
  await db.profile.put({ id: 'singleton', adultConfirmedAt: '2026-12-01T10:00:00.000Z', adultNoticeVersion: 'v1', timeZoneId: SP, showReminderDetails: false, cycleEnabled: true, energyEnabled: true });
  await db.recurrencePlans.bulkPut([
    { id: 'rp-agua', moduleType: 'water', rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
    { id: 'rp-med', moduleType: 'medication', rule: { type: 'daily', times: ['08:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
    { id: 'rp-treino', moduleType: 'training', rule: { type: 'weekly_days', days: [1, 3], times: ['19:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  ]);
  await db.waterSettings.put({ id: 'singleton', recurrencePlanId: 'rp-agua', suggestedAmountMl: 250, quickAmountsMl: [250] });
  await db.waterLogs.put({ id: 'w1', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: SP, source: 'manual' });
  await db.medicationPlans.put({ id: 'm1', revision: 1, recurrencePlanId: 'rp-med', nameEnc: await cipher.encrypt('Vitamina D'), instructionsEnc: await cipher.encrypt('após o café') });
  await db.medicationLogs.put({ id: 'ml1', medicationPlanId: 'm1', occurrenceKey: 'occ-med-1', status: 'taken', scheduledAtSnapshot: AGORA, planRevisionSnapshot: 1, recordedAtUtc: AGORA, nameSnapshotEnc: await cipher.encrypt('Vitamina D'), instructionsSnapshotEnc: await cipher.encrypt('após o café') });
  await db.exercises.put({ id: 'ex1', name: 'Supino', instructions: '', primaryGroup: 'peito', equipment: 'barra', trackingMode: 'weight_reps', builtIn: false });
  await db.trainingPlans.put({ id: 'tp1', name: 'AB', revision: 1, days: [{ id: 'A', label: 'A', exercises: [{ exerciseId: 'ex1', plannedSets: 3 }] }], allowedWeekdays: [1, 3], isActive: true });
  await db.trainingQueue.put({ planId: 'tp1', nextDayIndex: 0, advanceCount: 0 });
  await db.workoutSessions.put({ id: 'ws1', planId: 'tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'occ-treino-0', status: 'completed', startedAtUtc: '2026-12-16T20:00:00.000Z', endedAtUtc: '2026-12-16T21:00:00.000Z' });
  await db.setLogs.put({ id: 's1', sessionId: 'ws1', exerciseId: 'ex1', exerciseNameSnapshot: 'Supino', trackingModeSnapshot: 'weight_reps', setIndex: 0, loadGrams: 40_000, reps: 10, isWarmup: false, loggedAtUtc: '2026-12-16T20:10:00.000Z' });
  await db.restTimers.put({ id: 'rt1', sessionId: 'ws1', status: 'completed', startedAtUtc: '2026-12-16T20:10:00.000Z', endsAtUtc: '2026-12-16T20:12:00.000Z' });

  // corte 2
  const perBase = { energyMilliKcal: 130_000, proteinMg: 2_500, carbsMg: 28_000, fatMg: 300 };
  await db.foods.put({ id: 'f1', name: 'Arroz', baseQuantityMilli: 100_000, baseUnit: 'g', perBase, revision: 1, createdAtUtc: AGORA, updatedAtUtc: AGORA });
  await db.mealRecords.put({ id: 'mr1', mealType: 'lunch', occurredAtUtc: AGORA, localDate: '2026-12-16', timeZoneId: SP, createdAtUtc: AGORA });
  await db.mealItems.put({ id: 'mi1', mealRecordId: 'mr1', foodId: 'f1', foodNameSnapshot: 'Arroz', baseQuantityMilliSnapshot: 100_000, baseUnitSnapshot: 'g', perBaseSnapshot: perBase, consumedQuantityMilli: 100_000, totals: perBase });
  await db.mealTemplates.put({ id: 'mt1', name: 'Almoço', mealType: 'lunch', items: [], createdAtUtc: AGORA, updatedAtUtc: AGORA });
  await db.dietGoals.put({ id: 'current', dailyEnergyKcal: 2_000, updatedAtUtc: AGORA });
  await db.nutritionDays.put({ localDate: '2026-12-16', complete: true, markedAtUtc: AGORA });
  await db.focusPlans.put({ id: 'fp1', name: 'Estudo', targetDurationSeconds: 1_500, weekdays: [1, 2], revision: 1, createdAtUtc: AGORA, updatedAtUtc: AGORA });
  await db.focusSessions.put({ id: 'fs1', planId: 'fp1', activityNameSnapshot: 'Estudo', targetDurationSecondsSnapshot: 1_500, planRevisionSnapshot: 1, startedAtUtc: AGORA, status: 'completed', pauses: [], endedAtUtc: '2026-12-16T12:25:00.000Z', endConfirmationSource: 'normal', validSeconds: 1_500, localDate: '2026-12-16', timeZoneId: SP });
  await db.cycleEntries.put({ id: 'c1', createdAtUtc: AGORA, payloadEnc: await sealJson(cipher, { entryType: 'bleeding_start', occurredOn: '2026-12-10', symptoms: [] }) });
  await db.consentRecords.bulkPut([
    { id: 'cs-ciclo', scope: 'cycle', policyVersion: CYCLE_CONSENT_VERSION, grantedAtUtc: AGORA },
    { id: 'cs-ciclo-antigo', scope: 'cycle', policyVersion: CYCLE_CONSENT_VERSION, grantedAtUtc: '2026-11-01T10:00:00.000Z', revokedAtUtc: '2026-11-05T10:00:00.000Z' },
    { id: 'cs-energia', scope: 'energy', policyVersion: ENERGY_CONSENT_VERSION, grantedAtUtc: AGORA },
  ]);
  await db.xpLedger.bulkPut([
    xp('xp-treino', 'training', trainingRewardKey('occ-treino-0'), 'tp1', 'ws1'),
    xp('xp-foco', 'focus', focusRewardKey('fs1'), 'fp1', 'fs1'),
  ]);
  await db.weightLogs.put({ id: 'p1', recordedAtUtc: AGORA, localDate: '2026-12-16', timeZoneId: SP, createdAtUtc: AGORA, weightGramsEnc: await sealJson(cipher, 70_000) });
  await db.energyProfiles.put({ id: 'ep1', effectiveFrom: '2026-12-01', createdAtUtc: AGORA, payloadEnc: await sealJson(cipher, { trainingIntensity: 'moderate', heightCm: 170 }) });
}

async function contagens(): Promise<Record<UserDataTable, number>> {
  const r = {} as Record<UserDataTable, number>;
  for (const t of USER_DATA_TABLES) r[t] = await db.table(t).count();
  return r;
}

/** Contagens das tabelas fora de `alvo`, para checar que nada mais foi tocado. */
async function contagensFora(alvo: readonly UserDataTable[]): Promise<Partial<Record<UserDataTable, number>>> {
  const c = await contagens();
  const r: Partial<Record<UserDataTable, number>> = {};
  for (const t of USER_DATA_TABLES) if (!alvo.includes(t)) r[t] = c[t];
  return r;
}

async function fotografar(): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of [...USER_DATA_TABLES, 'keys'] as const) foto[t] = await db.table(t).toArray();
  return foto;
}

async function idsXp(): Promise<string[]> {
  return (await db.xpLedger.toCollection().primaryKeys()).map(String).sort();
}

async function escoposDeConsentimento(): Promise<string[]> {
  return (await db.consentRecords.toArray()).map((r) => r.scope).sort();
}

const NUTRICAO: readonly UserDataTable[] = ['foods', 'mealRecords', 'mealItems', 'mealTemplates', 'dietGoals', 'nutritionDays'];
const FOCO: readonly UserDataTable[] = ['focusPlans', 'focusSessions', 'xpLedger'];
const CICLO: readonly UserDataTable[] = ['cycleEntries', 'consentRecords', 'profile'];
const ENERGIA: readonly UserDataTable[] = ['weightLogs', 'energyProfiles', 'consentRecords', 'profile'];
const TREINO: readonly UserDataTable[] = ['exercises', 'trainingPlans', 'trainingQueue', 'workoutSessions', 'setLogs', 'restTimers', 'recurrencePlans', 'xpLedger'];

// ---------------------------------------------------------------------------
// Alimentação
// ---------------------------------------------------------------------------

describe('DeleteService.deleteModule: Alimentação', () => {
  it('apaga alimentos, refeições, itens, modelos, metas e marcas de dia completo', async () => {
    await expect(excluir('nutrition')).resolves.toBeUndefined();

    const c = await contagens();
    for (const t of NUTRICAO) expect(c[t], t).toBe(0);
  });

  it('não toca em nenhuma outra tabela (nem XP, nem recorrências, nem perfil)', async () => {
    const antes = await contagensFora(NUTRICAO);

    await expect(excluir('nutrition')).resolves.toBeUndefined();

    expect(await contagensFora(NUTRICAO)).toEqual(antes);
    expect(await db.keys.count()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Foco
// ---------------------------------------------------------------------------

describe('DeleteService.deleteModule: Foco', () => {
  it('apaga planos e sessões de foco', async () => {
    await expect(excluir('focus')).resolves.toBeUndefined();

    expect(await db.focusPlans.count()).toBe(0);
    expect(await db.focusSessions.count()).toBe(0);
  });

  it('apaga o XP de foco e mantém o XP de treino', async () => {
    await expect(excluir('focus')).resolves.toBeUndefined();

    expect(await idsXp()).toEqual(['xp-treino']);
  });

  it('não toca nas outras tabelas', async () => {
    const antes = await contagensFora(FOCO);

    await expect(excluir('focus')).resolves.toBeUndefined();

    expect(await contagensFora(FOCO)).toEqual(antes);
  });

  it('mesma transação: falha ao apagar o XP de foco mantém planos e sessões', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.xpLedger.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada no XP');
    });

    await expect(excluir('focus')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });

  it('mesma transação: falha ao apagar as sessões de foco mantém o XP de foco', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.focusSessions.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada nas sessões');
    });

    await expect(excluir('focus')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Treino (com XP)
// ---------------------------------------------------------------------------

describe('DeleteService.deleteModule: Treino apaga o XP do treino', () => {
  it('apaga o XP de treino e mantém o XP de foco', async () => {
    await service.deleteModule('training');

    expect(await idsXp()).toEqual(['xp-foco']);
  });

  it('continua apagando as tabelas e a recorrência de treino, sem tocar no corte 2 fora do XP', async () => {
    const antes = await contagensFora(TREINO);

    await service.deleteModule('training');

    const c = await contagens();
    for (const t of ['exercises', 'trainingPlans', 'trainingQueue', 'workoutSessions', 'setLogs', 'restTimers'] as const) expect(c[t], t).toBe(0);
    expect((await db.recurrencePlans.toArray()).map((p) => p.moduleType).sort()).toEqual(['medication', 'water']);
    expect(await contagensFora(TREINO)).toEqual(antes);
  });

  it('mesma transação: falha ao apagar o XP de treino mantém sessões, séries e recorrência', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.xpLedger.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada no XP');
    });

    await expect(service.deleteModule('training')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });

  it('mesma transação: falha ao apagar as sessões de treino mantém o XP de treino', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.workoutSessions.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada nas sessões');
    });

    await expect(service.deleteModule('training')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Ciclo
// ---------------------------------------------------------------------------

describe('DeleteService.deleteModule: Ciclo', () => {
  it('apaga os registros do ciclo', async () => {
    await expect(excluir('cycle')).resolves.toBeUndefined();

    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('apaga todos os consentimentos do ciclo (vigente e revogado) e mantém o do Balanço', async () => {
    await expect(excluir('cycle')).resolves.toBeUndefined();

    expect(await escoposDeConsentimento()).toEqual(['energy']);
  });

  it('desliga o flag do Ciclo e mantém o do Balanço e o resto do perfil', async () => {
    const perfilAntes = await db.profile.get('singleton');

    await expect(excluir('cycle')).resolves.toBeUndefined();

    expect(await db.profile.get('singleton')).toEqual({ ...perfilAntes, cycleEnabled: false });
  });

  it('o repositório do Ciclo passa a dizer desligado', async () => {
    const repo = new CycleRepository(db, cipher, new ConsentRepository(db));
    expect(await repo.isEnabled()).toBe(true);

    await expect(excluir('cycle')).resolves.toBeUndefined();

    expect(await repo.isEnabled()).toBe(false);
  });

  it('não toca nas outras tabelas', async () => {
    const antes = await contagensFora(CICLO);

    await expect(excluir('cycle')).resolves.toBeUndefined();

    expect(await contagensFora(CICLO)).toEqual(antes);
  });

  it('mesma transação: falha ao apagar o consentimento mantém registros e flag', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.consentRecords.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada no consentimento');
    });

    await expect(excluir('cycle')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Balanço
// ---------------------------------------------------------------------------

describe('DeleteService.deleteModule: Balanço', () => {
  it('apaga pesos e perfis de energia', async () => {
    await expect(excluir('energy')).resolves.toBeUndefined();

    expect(await db.weightLogs.count()).toBe(0);
    expect(await db.energyProfiles.count()).toBe(0);
  });

  it('apaga o consentimento do Balanço e mantém os do Ciclo', async () => {
    await expect(excluir('energy')).resolves.toBeUndefined();

    expect(await escoposDeConsentimento()).toEqual(['cycle', 'cycle']);
  });

  it('desliga o flag do Balanço e mantém o do Ciclo e o resto do perfil', async () => {
    const perfilAntes = await db.profile.get('singleton');

    await expect(excluir('energy')).resolves.toBeUndefined();

    expect(await db.profile.get('singleton')).toEqual({ ...perfilAntes, energyEnabled: false });
  });

  it('o repositório do Balanço passa a dizer desligado', async () => {
    const repo = new EnergyRepository(db, cipher, new ConsentRepository(db));
    expect(await repo.isEnabled()).toBe(true);

    await expect(excluir('energy')).resolves.toBeUndefined();

    expect(await repo.isEnabled()).toBe(false);
  });

  it('não toca nas outras tabelas (refeições e marcas de dia completo ficam)', async () => {
    const antes = await contagensFora(ENERGIA);

    await expect(excluir('energy')).resolves.toBeUndefined();

    expect(await contagensFora(ENERGIA)).toEqual(antes);
  });

  it('mesma transação: falha ao apagar os pesos mantém consentimento e flag', async () => {
    const antes = await fotografar();
    let falhou = false;
    db.weightLogs.hook('deleting', () => {
      falhou = true;
      throw new Error('falha injetada nos pesos');
    });

    await expect(excluir('energy')).rejects.toThrow();

    expect(falhou).toBe(true);
    expect(await fotografar()).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------
// Excluir tudo (regressão com as tabelas novas)
// ---------------------------------------------------------------------------

describe('DeleteService.deleteEverything (corte 2)', () => {
  it('apaga também todas as tabelas do corte 2, inclusive nutritionDays', async () => {
    await service.deleteEverything();

    const c = await contagens();
    for (const t of CUT2_TABLES) expect(c[t], t).toBe(0);
    expect(await db.keys.count()).toBe(0);
  });
});
