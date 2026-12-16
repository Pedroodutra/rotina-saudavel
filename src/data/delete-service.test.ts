import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB, USER_DATA_TABLES, type UserDataTable } from './db';
import { FieldCipher } from './field-cipher';
import { DeleteService } from './delete-service';

const SP = 'America/Sao_Paulo';

let db: RotinaDB;
let cipher: FieldCipher;
let service: DeleteService;

beforeEach(async () => {
  db = new RotinaDB(`teste-exclusao-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  service = new DeleteService(db);
  await semear();
});

afterEach(async () => {
  await db.delete();
});

/** Um registro em cada tabela de usuário e uma recorrência por módulo. */
async function semear(): Promise<void> {
  await db.profile.put({ id: 'singleton', adultConfirmedAt: '2026-12-01T10:00:00.000Z', adultNoticeVersion: 'v1', timeZoneId: SP, showReminderDetails: false });
  await db.recurrencePlans.bulkPut([
    { id: 'rp-agua', moduleType: 'water', rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
    { id: 'rp-med', moduleType: 'medication', rule: { type: 'daily', times: ['08:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
    { id: 'rp-treino', moduleType: 'training', rule: { type: 'weekly_days', days: [1, 3], times: ['19:00'] }, anchorDate: '2026-12-01', timeZoneId: SP, enabled: true },
  ]);
  await db.waterSettings.put({ id: 'singleton', recurrencePlanId: 'rp-agua', suggestedAmountMl: 250, quickAmountsMl: [250] });
  await db.waterLogs.put({ id: 'w1', amountMl: 250, occurredAtUtc: '2026-12-16T10:00:00.000Z', timeZoneId: SP, source: 'manual' });
  await db.medicationPlans.put({ id: 'm1', revision: 1, recurrencePlanId: 'rp-med', nameEnc: await cipher.encrypt('Vitamina D'), instructionsEnc: await cipher.encrypt('após o café') });
  await db.medicationLogs.put({
    id: 'ml1',
    medicationPlanId: 'm1',
    occurrenceKey: 'occ-med-1',
    status: 'taken',
    scheduledAtSnapshot: '2026-12-16T11:00:00.000Z',
    planRevisionSnapshot: 1,
    recordedAtUtc: '2026-12-16T11:05:00.000Z',
    nameSnapshotEnc: await cipher.encrypt('Vitamina D'),
    instructionsSnapshotEnc: await cipher.encrypt('após o café'),
  });
  await db.exercises.put({ id: 'ex1', name: 'Supino', instructions: '', primaryGroup: 'peito', equipment: 'barra', trackingMode: 'weight_reps', builtIn: false });
  await db.trainingPlans.put({ id: 'tp1', name: 'AB', revision: 1, days: [{ id: 'A', label: 'A', exercises: [{ exerciseId: 'ex1', plannedSets: 3 }] }], allowedWeekdays: [1, 3], isActive: true });
  await db.trainingQueue.put({ planId: 'tp1', nextDayIndex: 0, advanceCount: 0 });
  await db.workoutSessions.put({ id: 'ws1', planId: 'tp1', planRevisionSnapshot: 1, dayId: 'A', dayLabelSnapshot: 'A', occurrenceKey: 'occ-treino-0', status: 'in_progress', startedAtUtc: '2026-12-16T20:00:00.000Z' });
  await db.setLogs.put({ id: 's1', sessionId: 'ws1', exerciseId: 'ex1', exerciseNameSnapshot: 'Supino', trackingModeSnapshot: 'weight_reps', setIndex: 0, loadGrams: 40_000, reps: 10, isWarmup: false, loggedAtUtc: '2026-12-16T20:10:00.000Z' });
  await db.restTimers.put({ id: 'rt1', sessionId: 'ws1', status: 'running', startedAtUtc: '2026-12-16T20:10:00.000Z', endsAtUtc: '2026-12-16T20:12:00.000Z' });
}

async function contagens(): Promise<Record<UserDataTable, number>> {
  const r = {} as Record<UserDataTable, number>;
  for (const t of USER_DATA_TABLES) r[t] = await db.table(t).count();
  return r;
}

async function modulosDasRecorrencias(): Promise<string[]> {
  return (await db.recurrencePlans.toArray()).map((p) => p.moduleType).sort();
}

describe('DeleteService.deleteModule', () => {
  it('água: apaga ajustes e registros de água', async () => {
    await service.deleteModule('water');

    expect(await db.waterSettings.count()).toBe(0);
    expect(await db.waterLogs.count()).toBe(0);
  });

  it('água: apaga só a recorrência de água', async () => {
    await service.deleteModule('water');

    expect(await modulosDasRecorrencias()).toEqual(['medication', 'training']);
  });

  it('água: não toca nos outros módulos nem no perfil', async () => {
    await service.deleteModule('water');

    const c = await contagens();
    expect(c).toMatchObject({ profile: 1, medicationPlans: 1, medicationLogs: 1, exercises: 1, trainingPlans: 1, trainingQueue: 1, workoutSessions: 1, setLogs: 1, restTimers: 1 });
  });

  it('medicamentos: apaga planos e registros de medicamento', async () => {
    await service.deleteModule('medication');

    expect(await db.medicationPlans.count()).toBe(0);
    expect(await db.medicationLogs.count()).toBe(0);
  });

  it('medicamentos: apaga só a recorrência de medicamento', async () => {
    await service.deleteModule('medication');

    expect(await modulosDasRecorrencias()).toEqual(['training', 'water']);
  });

  it('medicamentos: não toca nos outros módulos, no perfil nem na chave local', async () => {
    await service.deleteModule('medication');

    const c = await contagens();
    expect(c).toMatchObject({ profile: 1, waterSettings: 1, waterLogs: 1, exercises: 1, trainingPlans: 1, trainingQueue: 1, workoutSessions: 1, setLogs: 1, restTimers: 1 });
    expect(await db.keys.count()).toBe(1);
  });

  it('treino: apaga exercícios, divisões, fila, sessões, séries e timers', async () => {
    await service.deleteModule('training');

    const c = await contagens();
    expect(c).toMatchObject({ exercises: 0, trainingPlans: 0, trainingQueue: 0, workoutSessions: 0, setLogs: 0, restTimers: 0 });
  });

  it('treino: apaga só a recorrência de treino', async () => {
    await service.deleteModule('training');

    expect(await modulosDasRecorrencias()).toEqual(['medication', 'water']);
  });

  it('treino: não toca nos outros módulos nem no perfil', async () => {
    await service.deleteModule('training');

    const c = await contagens();
    expect(c).toMatchObject({ profile: 1, waterSettings: 1, waterLogs: 1, medicationPlans: 1, medicationLogs: 1 });
  });
});

describe('DeleteService.deleteEverything', () => {
  it('apaga todas as tabelas de dados do usuário', async () => {
    await service.deleteEverything();

    const c = await contagens();
    for (const t of USER_DATA_TABLES) expect(c[t], t).toBe(0);
  });

  it('apaga a chave local', async () => {
    await service.deleteEverything();

    expect(await db.keys.count()).toBe(0);
  });

  it('depois de apagar tudo, uma nova cifra cria outra chave e não abre os dados antigos', async () => {
    const antigo = await cipher.encrypt('Vitamina D');

    await service.deleteEverything();
    const nova = new FieldCipher(db);
    await nova.init();

    await expect(nova.decrypt(antigo)).rejects.toThrow();
  });
});
