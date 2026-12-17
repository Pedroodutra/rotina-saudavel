import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DaySummary } from '../../domain/day-summary';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import type { MealType } from '../../domain/nutrition';
import { expandPlan } from '../../domain/recurrence';
import type { TrainingPlan } from '../../domain/training/types';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from '../../domain/types';
import { createDataLayer, type DataLayer } from '..';
import { ALL_DATA_TABLES, RotinaDB } from '../db';

/**
 * T-319 (H23): `DaySummaryRepository` junta água, refeições com horário, remédios e
 * treino do dia, e calcula os dias seguidos. Só lê: nada é gravado.
 * Contratos inferidos:
 * - O dia e os horários usam o fuso do perfil (aqui, São Paulo).
 * - Remédio "feito" = registro `taken` ou `taken_late` da ocorrência do dia.
 * - Treino do dia = a próxima ocorrência da fila (`dayLabel`); se uma sessão foi
 *   concluída hoje, o treino do dia é o dessa sessão, feito.
 * - "Dia registrado" (streak) = algum registro de água, refeição, remédio ou treino
 *   concluído naquele dia local.
 * Os textos seguem o contrato de `day-summary.test.ts`.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const DIA: LocalDate = '2026-12-17';

/** Hora local de São Paulo (UTC−3) num dia de dezembro de 2026 → UTC. */
function sp(hhmm: LocalTime, dia = 17): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, dia, (h ?? 0) + 3, m ?? 0)).toISOString();
}

const AGORA = sp('12:20');

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-resumo-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
});

afterEach(async () => {
  await db.delete();
  await data.eventQueue.delete();
});

// ---- sementes -----------------------------------------------------------------

async function agua(totalMl: number, goalMl?: number): Promise<void> {
  await data.water.saveConfig(
    { start: '08:00', end: '22:00', intervalMinutes: 120 },
    { suggestedAmountMl: 250, quickAmountsMl: [250, 500], ...(goalMl !== undefined ? { dailyGoalMl: goalMl } : {}) },
    SP,
    '2026-12-01',
  );
  if (totalMl > 0) await data.water.addLog({ amountMl: totalMl, occurredAtUtc: sp('10:00'), timeZoneId: SP, source: 'manual' });
}

async function horario(label: string, mealType: MealType, hora: LocalTime): Promise<MealSchedule> {
  return data.mealSchedule.save(
    {
      mealType,
      label,
      plannedItems: [],
      remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
      rule: { type: 'daily', times: [hora] },
    },
    '2026-12-01T12:00:00.000Z',
  );
}

async function quatroRefeicoes(): Promise<Record<'cafe' | 'almoco' | 'lanche' | 'jantar', MealSchedule>> {
  return {
    cafe: await horario('Café da manhã', 'breakfast', '07:00'),
    almoco: await horario('Almoço', 'lunch', '12:30'),
    lanche: await horario('Lanche', 'snack', '16:00'),
    jantar: await horario('Jantar', 'dinner', '20:00'),
  };
}

/** Dois remédios no dia; os primeiros `tomados` ficam registrados como tomados. */
async function remedios(tomados: number): Promise<void> {
  const a = await data.medication.create({ name: 'Remédio A', instructions: '' }, { type: 'daily', times: ['08:00'] }, '2026-12-01');
  const b = await data.medication.create({ name: 'Remédio B', instructions: '' }, { type: 'daily', times: ['21:00'] }, '2026-12-01');
  const ativos = await data.medication.listActive();
  for (const plano of [a, b].slice(0, tomados)) {
    const recorrencia = ativos.find((x) => x.plan.id === plano.id)?.recurrence;
    if (!recorrencia) throw new Error('recorrência do remédio não encontrada');
    const [ocorrencia] = expandPlan(recorrencia, DIA, DIA);
    if (!ocorrencia) throw new Error('remédio sem ocorrência no dia');
    await data.medication.record(ocorrencia, 'taken', sp('08:05'));
  }
}

const PLANO_AB: TrainingPlan = {
  id: 'plano-ab',
  name: 'AB',
  revision: 1,
  days: [
    { id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] },
    { id: 'dia-b', label: 'B', exercises: [{ exerciseId: 'cat-supino-reto-halteres', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] },
  ],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

async function treinoAB(): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(PLANO_AB);
}

async function iniciarTreino(inicio: IsoUtc): Promise<string> {
  const ocorrencia = await data.training.nextOccurrence(DIA);
  if (!ocorrencia) throw new Error('sem ocorrência de treino');
  return (await data.training.startSession(ocorrencia, inicio)).id;
}

async function concluirTreino(inicio: IsoUtc, fim: IsoUtc): Promise<void> {
  const ocorrencia = await data.training.nextOccurrence(DIA);
  if (!ocorrencia) throw new Error('sem ocorrência de treino');
  await data.training.startSession(ocorrencia, inicio);
  await data.training.closeOccurrence(ocorrencia.occurrenceKey, 'completed', fim);
}

function rotulos(s: DaySummary): string[] {
  return s.items.map((i) => i.label);
}

async function fotografar(): Promise<Record<string, unknown[]>> {
  const foto: Record<string, unknown[]> = {};
  for (const t of ALL_DATA_TABLES) foto[t] = await db.table(t).toArray();
  return foto;
}

// ---------------------------------------------------------------------------

describe('DaySummaryRepository.summary', () => {
  it('aceite H23: água 1.250/2.000 ml, refeições 2 de 4, remédios 1 de 2, treino A pendente', async () => {
    await agua(1_250, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.markEaten(r.cafe.id, DIA, sp('07:10'));
    await data.mealSchedule.markEaten(r.almoco.id, DIA, sp('12:10'));
    await remedios(1);
    await treinoAB();

    const s = await data.daySummary.summary(DIA, AGORA);

    expect(rotulos(s)).toEqual(['Água 1.250/2.000 ml', 'Refeições 2 de 4', 'Remédios 1 de 2', 'Treino A pendente']);
  });

  it('a linha "Faltam" junta água, refeições pendentes, remédios e treino', async () => {
    await agua(1_250, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.markEaten(r.cafe.id, DIA, sp('07:10'));
    await data.mealSchedule.markEaten(r.almoco.id, DIA, sp('12:10'));
    await data.mealSchedule.markEaten(r.lanche.id, DIA, sp('12:15'));
    await treinoAB();

    expect((await data.daySummary.summary(DIA, AGORA)).pendingLine).toBe('Faltam: 750 ml de água · jantar · treino A');
  });

  it('soma toda a água do dia local (e só dele)', async () => {
    await agua(1_000, 2_000);
    await data.water.addLog({ amountMl: 250, occurredAtUtc: sp('11:00'), timeZoneId: SP, source: 'quick_add' });
    // 23:30 do dia 16 em São Paulo (02:30 UTC do dia 17): é de ontem.
    await data.water.addLog({ amountMl: 500, occurredAtUtc: '2026-12-17T02:30:00.000Z', timeZoneId: SP, source: 'manual' });

    expect(rotulos(await data.daySummary.summary(DIA, AGORA))).toContain('Água 1.250/2.000 ml');
  });

  it('aceite H23: treino em andamento e almoço "depois do treino" ⇒ "Almoço · depois do treino"', async () => {
    await agua(0, 2_000);
    const r = await quatroRefeicoes();
    await treinoAB();
    const sessao = await iniciarTreino(sp('12:00'));
    await data.mealSchedule.postpone(r.almoco.id, DIA, { afterWorkoutSessionId: sessao }, AGORA);

    expect(rotulos(await data.daySummary.summary(DIA, AGORA))).toContain('Almoço · depois do treino');
  });

  it('almoço das 12:30 adiado +30 min ⇒ o painel mostra o horário novo, "Almoço · 13:00"', async () => {
    await agua(0, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.postpone(r.almoco.id, DIA, { minutes: 30 }, AGORA);

    const s = await data.daySummary.summary(DIA, AGORA);
    expect(rotulos(s)).toContain('Almoço · 13:00');
    expect(rotulos(s).join(' | ')).not.toContain('12:30');
  });

  it('lanche juntado ao jantar ⇒ "Refeições 2 de 3" e "jantar (com lanche)" em "Faltam"', async () => {
    await agua(2_000, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.markEaten(r.cafe.id, DIA, sp('07:10'));
    await data.mealSchedule.markEaten(r.almoco.id, DIA, sp('12:10'));
    await data.mealSchedule.mergeIntoNext(r.lanche.id, DIA, AGORA);

    const s = await data.daySummary.summary(DIA, AGORA);
    expect(rotulos(s)).toContain('Refeições 2 de 3');
    expect(s.pendingLine).toBe('Faltam: jantar (com lanche)');
  });

  it('refeição arquivada não entra no resumo', async () => {
    await agua(0, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.archive(r.lanche.id, AGORA);

    expect(rotulos(await data.daySummary.summary(DIA, AGORA))).toContain('Refeições 0 de 3');
  });

  it('treino concluído hoje ⇒ "Treino A feito" e fora de "Faltam"', async () => {
    await agua(2_000, 2_000);
    await treinoAB();
    await concluirTreino(sp('10:00'), sp('11:00'));

    const s = await data.daySummary.summary(DIA, AGORA);
    expect(rotulos(s)).toContain('Treino A feito');
    expect(s.pendingLine).toBeUndefined();
  });

  it('sem plano de treino ⇒ sem item de treino', async () => {
    await agua(0, 2_000);
    expect((await data.daySummary.summary(DIA, AGORA)).items.some((i) => i.target === 'training')).toBe(false);
  });

  it('sem remédios cadastrados ⇒ sem item de remédios', async () => {
    await agua(0, 2_000);
    expect((await data.daySummary.summary(DIA, AGORA)).items.some((i) => i.target === 'medications')).toBe(false);
  });

  it('sem configuração de água, mostra só o total, sem cobrar meta', async () => {
    const s = await data.daySummary.summary(DIA, AGORA);
    expect(s.items.find((i) => i.target === 'water')?.label).toBe('Água 0 ml');
    expect(s.pendingLine).toBeUndefined();
  });

  it('não grava nada', async () => {
    await agua(1_250, 2_000);
    const r = await quatroRefeicoes();
    await data.mealSchedule.markEaten(r.cafe.id, DIA, sp('07:10'));
    await remedios(1);
    await treinoAB();
    const antes = await fotografar();

    await data.daySummary.summary(DIA, AGORA);

    expect(await fotografar()).toEqual(antes);
  });
});

describe('DaySummaryRepository.streak', () => {
  async function aguaEm(dia: number, hora: LocalTime = '10:00'): Promise<void> {
    await data.water.addLog({ amountMl: 250, occurredAtUtc: sp(hora, dia), timeZoneId: SP, source: 'manual' });
  }

  it('sem nenhum registro ⇒ 0 e 0', async () => {
    expect(await data.daySummary.streak(DIA)).toEqual({ current: 0, best: 0 });
  });

  it('água em 15, 16 e 17 ⇒ 3 dias seguidos', async () => {
    for (const d of [15, 16, 17]) await aguaEm(d);
    expect(await data.daySummary.streak(DIA)).toEqual({ current: 3, best: 3 });
  });

  it('qualquer módulo conta: refeição, remédio e treino emendam a sequência da água', async () => {
    await aguaEm(17);
    const refeicao = await data.nutrition.createMeal({ mealType: 'lunch', occurredAtUtc: sp('12:30', 16), timeZoneId: SP }, sp('12:30', 16));
    expect(refeicao.localDate).toBe('2026-12-16');
    await data.medication.create({ name: 'Remédio A', instructions: '' }, { type: 'daily', times: ['08:00'] }, '2026-12-01');
    const [{ recurrence } = { recurrence: undefined }] = await data.medication.listActive();
    if (!recurrence) throw new Error('sem recorrência');
    const [ocorrencia] = expandPlan(recurrence, '2026-12-15', '2026-12-15');
    if (!ocorrencia) throw new Error('sem ocorrência');
    await data.medication.record(ocorrencia, 'taken', sp('08:05', 15));
    await db.workoutSessions.add({
      id: 'sessao-14',
      planId: 'plano',
      planRevisionSnapshot: 1,
      dayId: 'dia-a',
      dayLabelSnapshot: 'A',
      occurrenceKey: 'plano#14',
      status: 'completed',
      startedAtUtc: sp('18:00', 14),
      endedAtUtc: sp('19:00', 14),
    });

    expect((await data.daySummary.streak(DIA)).current).toBe(4);
  });

  it('hoje ainda sem registro não zera a sequência', async () => {
    for (const d of [14, 15, 16]) await aguaEm(d);
    expect((await data.daySummary.streak(DIA)).current).toBe(3);
  });

  it('um dia sem registro encerra a sequência atual e a melhor fica', async () => {
    for (const d of [10, 11, 12, 13, 15, 16, 17]) await aguaEm(d);
    expect(await data.daySummary.streak(DIA)).toEqual({ current: 3, best: 4 });
  });

  it('o dia é o local do perfil: água às 23:30 de São Paulo conta no dia 16', async () => {
    await aguaEm(15);
    // 02:30 UTC do dia 17 = 23:30 do dia 16 em São Paulo.
    await data.water.addLog({ amountMl: 250, occurredAtUtc: '2026-12-17T02:30:00.000Z', timeZoneId: SP, source: 'manual' });
    expect((await data.daySummary.streak(DIA)).current).toBe(2);
  });

  it('não grava nada', async () => {
    for (const d of [15, 16, 17]) await aguaEm(d);
    const antes = await fotografar();
    await data.daySummary.streak(DIA);
    expect(await fotografar()).toEqual(antes);
  });
});
