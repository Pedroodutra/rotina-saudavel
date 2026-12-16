import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import type { TimeZoneId } from '../../domain/types';
import type { WaterLog, WaterSettings, WaterWindow } from '../../domain/water';
import { WaterRepository } from './water-repo';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const HOJE = '2026-12-16';
const JANELA: WaterWindow = { start: '08:00', end: '22:00', intervalMinutes: 60 };
const AJUSTES: Omit<WaterSettings, 'recurrencePlanId'> = {
  suggestedAmountMl: 250,
  quickAmountsMl: [150, 250, 500],
};

let db: RotinaDB;
let repo: WaterRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-agua-${crypto.randomUUID()}`);
  repo = new WaterRepository(db);
});

afterEach(async () => {
  await db.delete();
});

function consumo(occurredAtUtc: string, extra: Partial<Omit<WaterLog, 'id'>> = {}): Omit<WaterLog, 'id'> {
  return { amountMl: 250, occurredAtUtc, timeZoneId: SAO_PAULO, source: 'manual', ...extra };
}

describe('WaterRepository: configuração', () => {
  it('getConfig devolve undefined antes de configurar', async () => {
    expect(await repo.getConfig()).toBeUndefined();
  });

  it('saveConfig grava os ajustes e um plano daily_window ligado a eles', async () => {
    await repo.saveConfig(JANELA, AJUSTES, SAO_PAULO, HOJE);

    const config = await repo.getConfig();
    expect(config?.settings).toMatchObject(AJUSTES);
    expect(config?.settings.recurrencePlanId).toBe(config?.plan.id);
    expect(config?.plan).toMatchObject({
      moduleType: 'water',
      rule: { type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 },
      anchorDate: HOJE,
      timeZoneId: SAO_PAULO,
      enabled: true,
    });
  });

  it('salvar de novo atualiza o mesmo plano em vez de criar outro', async () => {
    await repo.saveConfig(JANELA, AJUSTES, SAO_PAULO, HOJE);
    const primeiro = await repo.getConfig();

    await repo.saveConfig({ start: '09:00', end: '21:00', intervalMinutes: 90 }, { ...AJUSTES, dailyGoalMl: 2000 }, SAO_PAULO, HOJE);

    const config = await repo.getConfig();
    expect(await db.recurrencePlans.count()).toBe(1);
    expect(await db.waterSettings.count()).toBe(1);
    expect(config?.plan.id).toBe(primeiro?.plan.id);
    expect(config?.plan.rule).toEqual({ type: 'daily_window', start: '09:00', end: '21:00', intervalMinutes: 90 });
    expect(config?.settings.dailyGoalMl).toBe(2000);
  });

  it('janela inválida (intervalo < 15 min) é recusada e nada é gravado', async () => {
    await expect(
      repo.saveConfig({ start: '08:00', end: '22:00', intervalMinutes: 10 }, AJUSTES, SAO_PAULO, HOJE),
    ).rejects.not.toThrow('não implementado');

    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.waterSettings.count()).toBe(0);
  });

  it('ajustes inválidos (quantidade zero) são recusados e nada é gravado', async () => {
    await expect(repo.saveConfig(JANELA, { ...AJUSTES, suggestedAmountMl: 0 }, SAO_PAULO, HOJE)).rejects.not.toThrow('não implementado');

    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.waterSettings.count()).toBe(0);
  });

  it('plano e ajustes são gravados na mesma transação: falha nos ajustes não deixa plano solto', async () => {
    db.waterSettings.hook('creating', () => {
      throw new Error('falha injetada');
    });

    await expect(repo.saveConfig(JANELA, AJUSTES, SAO_PAULO, HOJE)).rejects.toThrow('falha injetada');

    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.waterSettings.count()).toBe(0);
  });
});

describe('WaterRepository: registros', () => {
  it('addLog devolve o registro com id e o persiste', async () => {
    const log = await repo.addLog(consumo('2026-12-16T12:00:00.000Z'));

    expect(log.id).toEqual(expect.any(String));
    expect(await db.waterLogs.get(log.id)).toMatchObject(consumo('2026-12-16T12:00:00.000Z'));
  });

  it('duplo toque no mesmo lembrete (mesma occurrenceKey) grava um único registro', async () => {
    const dados = consumo('2026-12-16T12:00:00.000Z', { source: 'reminder', occurrenceKey: 'agua|2026-12-16|09:00' });

    const primeiro = await repo.addLog(dados);
    const segundo = await repo.addLog({ ...dados, occurredAtUtc: '2026-12-16T12:00:01.000Z' });

    expect(await db.waterLogs.count()).toBe(1);
    expect(segundo.id).toBe(primeiro.id);
  });

  it('registros manuais sem occurrenceKey não são deduplicados', async () => {
    await repo.addLog(consumo('2026-12-16T12:00:00.000Z'));
    await repo.addLog(consumo('2026-12-16T12:00:00.000Z'));

    expect(await db.waterLogs.count()).toBe(2);
  });

  it('removeLog apaga o registro', async () => {
    const log = await repo.addLog(consumo('2026-12-16T12:00:00.000Z'));

    await repo.removeLog(log.id);

    expect(await db.waterLogs.count()).toBe(0);
  });

  it('logsOn usa o dia local do fuso: 02:00 UTC de 16/12 é 15/12 em São Paulo', async () => {
    await repo.addLog(consumo('2026-12-16T02:00:00.000Z')); // 15/12 23:00 local
    const doDia = await repo.addLog(consumo('2026-12-16T12:00:00.000Z')); // 16/12 09:00 local
    await repo.addLog(consumo('2026-12-17T03:30:00.000Z')); // 17/12 00:30 local

    const logs = await repo.logsOn(HOJE, SAO_PAULO);

    expect(logs.map((l) => l.id)).toEqual([doDia.id]);
  });

  it('logsBetween devolve só registros dentro do intervalo UTC', async () => {
    await repo.addLog(consumo('2026-12-15T12:00:00.000Z'));
    const dentro = await repo.addLog(consumo('2026-12-16T12:00:00.000Z'));
    await repo.addLog(consumo('2026-12-18T12:00:00.000Z'));

    const logs = await repo.logsBetween('2026-12-16T00:00:00.000Z', '2026-12-17T00:00:00.000Z');

    expect(logs.map((l) => l.id)).toEqual([dentro.id]);
  });
});
