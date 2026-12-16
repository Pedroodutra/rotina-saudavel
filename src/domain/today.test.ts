import { describe, expect, it } from 'vitest';
import type { MedicationLog, MedicationPlan } from './medication';
import { buildTodayView, type TimelineItem, type TodayInput } from './today';
import type { TrainingOccurrence } from './training/types';
import type { Occurrence } from './types';
import type { WaterLog } from './water';

const SAO_PAULO = 'America/Sao_Paulo';
const HOJE = '2026-12-16';

/** Converte HH:MM de São Paulo (UTC−3, sem horário de verão em 2026) para UTC. */
function utcDe(date: string, time: string): string {
  return new Date(`${date}T${time}:00.000-03:00`).toISOString();
}

function ocorrencia(planId: string, moduleType: 'water' | 'medication', time: string, date = HOJE): Occurrence {
  return {
    planId,
    moduleType,
    occurrenceKey: `${planId}|${date}|${time}|${SAO_PAULO}`,
    localDate: date,
    localTime: time,
    resolvedLocalTime: time,
    scheduledAtUtc: utcDe(date, time),
    timeZoneId: SAO_PAULO,
  };
}

function planoMed(id: string, name: string): MedicationPlan {
  return { id, name, instructions: 'conforme prescrição', revision: 1, recurrencePlanId: `rec-${id}` };
}

function logAgua(id: string, time: string, amountMl: number, extra: Partial<WaterLog> = {}, date = HOJE): WaterLog {
  return { id, amountMl, occurredAtUtc: utcDe(date, time), timeZoneId: SAO_PAULO, source: 'manual', ...extra };
}

function logMed(plan: MedicationPlan, occ: Occurrence, status: MedicationLog['status']): MedicationLog {
  return {
    id: `log-${occ.occurrenceKey}`,
    medicationPlanId: plan.id,
    occurrenceKey: occ.occurrenceKey,
    status,
    nameSnapshot: plan.name,
    instructionsSnapshot: plan.instructions,
    scheduledAtSnapshot: occ.scheduledAtUtc,
    planRevisionSnapshot: plan.revision,
    recordedAtUtc: occ.scheduledAtUtc,
  };
}

const treinoHoje: TrainingOccurrence = {
  planId: 'treino-1',
  occurrenceKey: 'treino-1|0',
  dayId: 'dia-a',
  dayLabel: 'A',
  localDate: HOJE,
};

function entrada(extra: Partial<TodayInput> = {}): TodayInput {
  return {
    date: HOJE,
    nowUtc: utcDe(HOJE, '12:00'),
    waterOccurrences: [],
    waterLogs: [],
    medicationOccurrences: [],
    medicationLogs: [],
    nextTraining: null,
    ...extra,
  };
}

function horario(item: TimelineItem): string | undefined {
  return item.kind === 'training' ? undefined : item.occurrence.scheduledAtUtc;
}

describe('buildTodayView', () => {
  it('dia sem nada planejado devolve linha do tempo vazia e total 0', () => {
    const view = buildTodayView(entrada());
    expect(view.items).toEqual([]);
    expect(view.waterTotalMl).toBe(0);
  });

  it('junta água e medicamentos numa linha do tempo ordenada por horário', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const omega = planoMed('med-2', 'Ômega 3');
    const view = buildTodayView(
      entrada({
        // entradas propositalmente fora de ordem
        waterOccurrences: [ocorrencia('agua', 'water', '14:00'), ocorrencia('agua', 'water', '08:00')],
        medicationOccurrences: [
          { occurrence: ocorrencia('rec-med-2', 'medication', '20:00'), plan: omega },
          { occurrence: ocorrencia('rec-med-1', 'medication', '09:30'), plan: vitD },
        ],
      }),
    );
    const naoTreino = view.items.filter((i) => i.kind !== 'training');
    expect(naoTreino.map((i) => [i.kind, horario(i)])).toEqual([
      ['water_reminder', utcDe(HOJE, '08:00')],
      ['medication', utcDe(HOJE, '09:30')],
      ['water_reminder', utcDe(HOJE, '14:00')],
      ['medication', utcDe(HOJE, '20:00')],
    ]);
  });

  it('ordena pelo horário absoluto (scheduledAtUtc)', () => {
    const view = buildTodayView(
      entrada({
        waterOccurrences: [
          ocorrencia('agua', 'water', '22:00'),
          ocorrencia('agua', 'water', '10:00'),
          ocorrencia('agua', 'water', '16:00'),
        ],
      }),
    );
    const horarios = view.items.map(horario);
    expect(horarios).toEqual([utcDe(HOJE, '10:00'), utcDe(HOJE, '16:00'), utcDe(HOJE, '22:00')]);
  });

  it('inclui o próximo treino quando ele é hoje', () => {
    const view = buildTodayView(entrada({ nextTraining: treinoHoje }));
    const treinos = view.items.filter((i) => i.kind === 'training');
    expect(treinos).toEqual([{ kind: 'training', occurrence: treinoHoje }]);
  });

  it('não inclui item de treino quando não há próximo treino', () => {
    const view = buildTodayView(entrada({ waterOccurrences: [ocorrencia('agua', 'water', '08:00')] }));
    expect(view.items.some((i) => i.kind === 'training')).toBe(false);
  });

  it('inclui o treino uma única vez junto com água e medicamentos', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const view = buildTodayView(
      entrada({
        waterOccurrences: [ocorrencia('agua', 'water', '08:00')],
        medicationOccurrences: [{ occurrence: ocorrencia('rec-med-1', 'medication', '09:00'), plan: vitD }],
        nextTraining: treinoHoje,
      }),
    );
    expect(view.items).toHaveLength(3);
    expect(view.items.filter((i) => i.kind === 'training')).toHaveLength(1);
  });

  it('lembrete de água com registro vinculado aparece como registrado', () => {
    const occ = ocorrencia('agua', 'water', '08:00');
    const view = buildTodayView(
      entrada({
        waterOccurrences: [occ],
        waterLogs: [logAgua('a1', '08:05', 250, { source: 'reminder', occurrenceKey: occ.occurrenceKey })],
      }),
    );
    expect(view.items[0]).toEqual({ kind: 'water_reminder', occurrence: occ, logged: true });
  });

  it('lembrete de água sem registro vinculado aparece como não registrado', () => {
    const occ = ocorrencia('agua', 'water', '08:00');
    const view = buildTodayView(
      entrada({ waterOccurrences: [occ], waterLogs: [logAgua('a1', '08:05', 250, { source: 'manual' })] }),
    );
    expect(view.items[0]).toEqual({ kind: 'water_reminder', occurrence: occ, logged: false });
  });

  it('registro de outro lembrete não marca este como registrado', () => {
    const occ8 = ocorrencia('agua', 'water', '08:00');
    const occ9 = ocorrencia('agua', 'water', '09:00');
    const view = buildTodayView(
      entrada({
        waterOccurrences: [occ8, occ9],
        waterLogs: [logAgua('a1', '09:01', 250, { source: 'reminder', occurrenceKey: occ9.occurrenceKey })],
      }),
    );
    expect(view.items.map((i) => (i.kind === 'water_reminder' ? i.logged : null))).toEqual([false, true]);
  });

  it('total de água soma só registros feitos no dia', () => {
    const view = buildTodayView(
      entrada({
        waterLogs: [
          logAgua('a1', '08:00', 250),
          logAgua('a2', '11:30', 500, { source: 'quick_add' }),
          logAgua('ontem', '23:00', 300, {}, '2026-12-15'),
          logAgua('amanha', '00:30', 400, {}, '2026-12-17'),
        ],
      }),
    );
    expect(view.waterTotalMl).toBe(750);
  });

  it('lembrete de água ignorado não conta no total', () => {
    const view = buildTodayView(
      entrada({ waterOccurrences: [ocorrencia('agua', 'water', '08:00'), ocorrencia('agua', 'water', '09:00')] }),
    );
    expect(view.waterTotalMl).toBe(0);
  });

  it('repassa a meta pessoal de água quando informada', () => {
    expect(buildTodayView(entrada(), 2000).waterGoalMl).toBe(2000);
  });

  it('sem meta pessoal, waterGoalMl fica indefinido', () => {
    expect(buildTodayView(entrada()).waterGoalMl).toBeUndefined();
  });

  it('medicamento com registro mostra a resposta informada', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const occ = ocorrencia('rec-med-1', 'medication', '08:00');
    const view = buildTodayView(
      entrada({
        medicationOccurrences: [{ occurrence: occ, plan: vitD }],
        medicationLogs: [logMed(vitD, occ, 'taken_late')],
      }),
    );
    expect(view.items[0]).toEqual({
      kind: 'medication',
      occurrence: occ,
      plan: vitD,
      response: { kind: 'answered', status: 'taken_late' },
    });
  });

  it('medicamento sem registro e já passado mostra "sem resposta registrada" (no_response)', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const occ = ocorrencia('rec-med-1', 'medication', '08:00');
    const view = buildTodayView(
      entrada({ nowUtc: utcDe(HOJE, '18:00'), medicationOccurrences: [{ occurrence: occ, plan: vitD }] }),
    );
    const item = view.items[0];
    if (item?.kind === 'medication') expect(item.response).toEqual({ kind: 'no_response' });
    else expect.fail('esperava item de medicamento');
  });

  it('medicamento sem registro e ainda por vir fica pendente', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const occ = ocorrencia('rec-med-1', 'medication', '20:00');
    const view = buildTodayView(
      entrada({ nowUtc: utcDe(HOJE, '12:00'), medicationOccurrences: [{ occurrence: occ, plan: vitD }] }),
    );
    const item = view.items[0];
    if (item?.kind === 'medication') expect(item.response).toEqual({ kind: 'pending' });
    else expect.fail('esperava item de medicamento');
  });

  it('associa cada registro de medicamento à sua ocorrência pela occurrenceKey', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const manha = ocorrencia('rec-med-1', 'medication', '08:00');
    const noite = ocorrencia('rec-med-1', 'medication', '20:00');
    const view = buildTodayView(
      entrada({
        nowUtc: utcDe(HOJE, '23:00'),
        medicationOccurrences: [
          { occurrence: manha, plan: vitD },
          { occurrence: noite, plan: vitD },
        ],
        medicationLogs: [logMed(vitD, noite, 'not_taken')],
      }),
    );
    const respostas = view.items.map((i) => (i.kind === 'medication' ? i.response : null));
    expect(respostas).toEqual([{ kind: 'no_response' }, { kind: 'answered', status: 'not_taken' }]);
  });

  it('não altera os dados de entrada (não grava nada)', () => {
    const vitD = planoMed('med-1', 'Vitamina D');
    const input = entrada({
      nowUtc: utcDe(HOJE, '23:00'),
      waterOccurrences: [ocorrencia('agua', 'water', '14:00'), ocorrencia('agua', 'water', '08:00')],
      waterLogs: [logAgua('a1', '08:00', 250)],
      medicationOccurrences: [{ occurrence: ocorrencia('rec-med-1', 'medication', '09:00'), plan: vitD }],
      medicationLogs: [],
      nextTraining: treinoHoje,
    });
    const copia = structuredClone(input);
    buildTodayView(input, 2000);
    expect(input).toEqual(copia);
    expect(input.medicationLogs).toHaveLength(0);
  });
});
