import { describe, expect, it } from 'vitest';
import type { Occurrence } from './types';
import {
  buildMedicationLog,
  describeOccurrenceResponse,
  reviseMedicationPlan,
  validateMedicationPlan,
  type MedicationLog,
  type MedicationLogStatus,
  type MedicationPlan,
} from './medication';

const SAO_PAULO = 'America/Sao_Paulo';

function plano(extra: Partial<MedicationPlan> = {}): MedicationPlan {
  return {
    id: 'med-1',
    name: 'Vitamina D',
    instructions: '1 cápsula após o café',
    revision: 1,
    recurrencePlanId: 'rec-med-1',
    ...extra,
  };
}

/** 08:00 em São Paulo (UTC−3) = 11:00 UTC. */
function ocorrencia(extra: Partial<Occurrence> = {}): Occurrence {
  return {
    planId: 'rec-med-1',
    moduleType: 'medication',
    occurrenceKey: 'rec-med-1|2026-12-16|08:00|America/Sao_Paulo',
    localDate: '2026-12-16',
    localTime: '08:00',
    resolvedLocalTime: '08:00',
    scheduledAtUtc: '2026-12-16T11:00:00.000Z',
    timeZoneId: SAO_PAULO,
    ...extra,
  };
}

function registro(status: MedicationLogStatus, extra: Partial<MedicationLog> = {}): MedicationLog {
  return {
    id: 'log-1',
    medicationPlanId: 'med-1',
    occurrenceKey: ocorrencia().occurrenceKey,
    status,
    nameSnapshot: 'Vitamina D',
    instructionsSnapshot: '1 cápsula após o café',
    scheduledAtSnapshot: '2026-12-16T11:00:00.000Z',
    planRevisionSnapshot: 1,
    recordedAtUtc: '2026-12-16T11:05:00.000Z',
    ...extra,
  };
}

describe('validateMedicationPlan', () => {
  it('aceita um plano com nome, instrução livre e revisão 1', () => {
    expect(validateMedicationPlan(plano())).toEqual({ ok: true });
  });

  it('aceita início e fim opcionais quando o início é antes do fim', () => {
    expect(validateMedicationPlan(plano({ startsOn: '2026-12-01', endsOn: '2026-12-31' }))).toEqual({ ok: true });
  });

  it('aceita início igual ao fim (tratamento de um dia)', () => {
    expect(validateMedicationPlan(plano({ startsOn: '2026-12-16', endsOn: '2026-12-16' }))).toEqual({ ok: true });
  });

  it('aceita instrução com qualquer texto, sem interpretar dose', () => {
    const resultado = validateMedicationPlan(plano({ instructions: 'tomar 2x se precisar; ver bula ✓' }));
    expect(resultado).toEqual({ ok: true });
  });

  it('rejeita nome vazio', () => {
    const resultado = validateMedicationPlan(plano({ name: '' }));
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.errors.length).toBeGreaterThan(0);
  });

  it('rejeita nome só com espaços', () => {
    expect(validateMedicationPlan(plano({ name: '   ' })).ok).toBe(false);
  });

  it('rejeita fim antes do início', () => {
    const resultado = validateMedicationPlan(plano({ startsOn: '2026-12-20', endsOn: '2026-12-10' }));
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.errors.length).toBeGreaterThan(0);
  });

  it('rejeita data de início em formato inválido', () => {
    expect(validateMedicationPlan(plano({ startsOn: '16/12/2026' })).ok).toBe(false);
  });

  it('rejeita data de fim inexistente', () => {
    expect(validateMedicationPlan(plano({ endsOn: '2026-02-30' })).ok).toBe(false);
  });

  it('rejeita revisão menor que 1', () => {
    expect(validateMedicationPlan(plano({ revision: 0 })).ok).toBe(false);
  });

  it('rejeita revisão não inteira', () => {
    expect(validateMedicationPlan(plano({ revision: 1.5 })).ok).toBe(false);
  });

  it('acumula mais de um erro quando há vários problemas', () => {
    const resultado = validateMedicationPlan(plano({ name: '', startsOn: '2026-12-20', endsOn: '2026-12-10' }));
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('reviseMedicationPlan', () => {
  it('editar a instrução incrementa a revisão', () => {
    const revisado = reviseMedicationPlan(plano(), { instructions: '2 cápsulas após o almoço' });
    expect(revisado.instructions).toBe('2 cápsulas após o almoço');
    expect(revisado.revision).toBe(2);
  });

  it('editar o nome incrementa a revisão', () => {
    const revisado = reviseMedicationPlan(plano(), { name: 'Vitamina D3' });
    expect(revisado.name).toBe('Vitamina D3');
    expect(revisado.revision).toBe(2);
  });

  it('editar nome e instrução juntos incrementa a revisão uma única vez', () => {
    const revisado = reviseMedicationPlan(plano({ revision: 3 }), { name: 'Ômega 3', instructions: '1 cápsula' });
    expect(revisado.revision).toBe(4);
  });

  it('mudar só as datas de início/fim não cria revisão', () => {
    const revisado = reviseMedicationPlan(plano(), { startsOn: '2026-12-01', endsOn: '2027-01-31' });
    expect(revisado.startsOn).toBe('2026-12-01');
    expect(revisado.endsOn).toBe('2027-01-31');
    expect(revisado.revision).toBe(1);
  });

  it('informar a mesma instrução de antes não cria revisão', () => {
    const revisado = reviseMedicationPlan(plano(), { instructions: '1 cápsula após o café' });
    expect(revisado.revision).toBe(1);
  });

  it('alterações vazias devolvem o plano igual, sem nova revisão', () => {
    expect(reviseMedicationPlan(plano(), {})).toEqual(plano());
  });

  it('não altera o plano original (imutável)', () => {
    const original = plano();
    const copia = structuredClone(original);
    reviseMedicationPlan(original, { instructions: 'outra instrução' });
    expect(original).toEqual(copia);
  });

  it('preserva id e recurrencePlanId', () => {
    const revisado = reviseMedicationPlan(plano(), { instructions: 'outra instrução' });
    expect(revisado.id).toBe('med-1');
    expect(revisado.recurrencePlanId).toBe('rec-med-1');
  });

  it('registros antigos mantêm o texto antigo depois de editar a instrução', () => {
    const v1 = plano();
    const logAntigo = buildMedicationLog(v1, ocorrencia(), 'taken', '2026-12-16T11:05:00.000Z', 'log-1');
    const v2 = reviseMedicationPlan(v1, { instructions: '2 cápsulas após o almoço' });
    const logNovo = buildMedicationLog(
      v2,
      ocorrencia({
        occurrenceKey: 'rec-med-1|2026-12-17|08:00|America/Sao_Paulo',
        localDate: '2026-12-17',
        scheduledAtUtc: '2026-12-17T11:00:00.000Z',
      }),
      'taken',
      '2026-12-17T11:02:00.000Z',
      'log-2',
    );
    expect(logAntigo.instructionsSnapshot).toBe('1 cápsula após o café');
    expect(logAntigo.planRevisionSnapshot).toBe(1);
    expect(logNovo.instructionsSnapshot).toBe('2 cápsulas após o almoço');
    expect(logNovo.planRevisionSnapshot).toBe(2);
  });
});

describe('buildMedicationLog', () => {
  it.each<MedicationLogStatus>(['taken', 'taken_late', 'not_taken'])(
    'marcar %s grava snapshot de nome, instrução, horário planejado e revisão',
    (status) => {
      const log = buildMedicationLog(
        plano({ revision: 3 }),
        ocorrencia(),
        status,
        '2026-12-16T12:30:00.000Z',
        'log-42',
      );
      expect(log).toEqual<MedicationLog>({
        id: 'log-42',
        medicationPlanId: 'med-1',
        occurrenceKey: 'rec-med-1|2026-12-16|08:00|America/Sao_Paulo',
        status,
        nameSnapshot: 'Vitamina D',
        instructionsSnapshot: '1 cápsula após o café',
        scheduledAtSnapshot: '2026-12-16T11:00:00.000Z',
        planRevisionSnapshot: 3,
        recordedAtUtc: '2026-12-16T12:30:00.000Z',
      });
    },
  );

  it('usa o horário planejado da ocorrência, não o horário do registro', () => {
    const log = buildMedicationLog(plano(), ocorrencia(), 'taken_late', '2026-12-16T15:00:00.000Z', 'log-1');
    expect(log.scheduledAtSnapshot).toBe('2026-12-16T11:00:00.000Z');
    expect(log.recordedAtUtc).toBe('2026-12-16T15:00:00.000Z');
  });

  it('copia a instrução literalmente, sem interpretar nem normalizar', () => {
    const texto = '  meio comprimido\n(se dor > 5)  ';
    const log = buildMedicationLog(plano({ instructions: texto }), ocorrencia(), 'taken', '2026-12-16T11:05:00.000Z', 'l');
    expect(log.instructionsSnapshot).toBe(texto);
  });

  it('o snapshot não muda se o objeto do plano for alterado depois', () => {
    const p = plano();
    const log = buildMedicationLog(p, ocorrencia(), 'taken', '2026-12-16T11:05:00.000Z', 'log-1');
    p.name = 'Outro nome';
    p.instructions = 'outra instrução';
    expect(log.nameSnapshot).toBe('Vitamina D');
    expect(log.instructionsSnapshot).toBe('1 cápsula após o café');
  });

  it('not_taken gera apenas o registro factual, sem campos de sugestão de dose', () => {
    const log = buildMedicationLog(plano(), ocorrencia(), 'not_taken', '2026-12-16T13:00:00.000Z', 'log-1');
    expect(log.status).toBe('not_taken');
    expect(Object.keys(log).sort()).toEqual(
      [
        'id',
        'medicationPlanId',
        'occurrenceKey',
        'status',
        'nameSnapshot',
        'instructionsSnapshot',
        'scheduledAtSnapshot',
        'planRevisionSnapshot',
        'recordedAtUtc',
      ].sort(),
    );
    expect(JSON.stringify(log).toLowerCase()).not.toMatch(/dobr|double/);
  });
});

describe('describeOccurrenceResponse', () => {
  it('com registro, mostra a resposta informada', () => {
    expect(describeOccurrenceResponse(ocorrencia(), registro('taken'), '2026-12-16T12:00:00.000Z')).toEqual({
      kind: 'answered',
      status: 'taken',
    });
  });

  it('com registro not_taken, mostra not_taken (não "sem resposta")', () => {
    expect(describeOccurrenceResponse(ocorrencia(), registro('not_taken'), '2026-12-16T20:00:00.000Z')).toEqual({
      kind: 'answered',
      status: 'not_taken',
    });
  });

  it('com registro taken_late, mostra taken_late', () => {
    expect(describeOccurrenceResponse(ocorrencia(), registro('taken_late'), '2026-12-16T20:00:00.000Z')).toEqual({
      kind: 'answered',
      status: 'taken_late',
    });
  });

  it('com registro feito antes do horário, já mostra como respondida', () => {
    const log = registro('taken', { recordedAtUtc: '2026-12-16T10:50:00.000Z' });
    expect(describeOccurrenceResponse(ocorrencia(), log, '2026-12-16T10:55:00.000Z')).toEqual({
      kind: 'answered',
      status: 'taken',
    });
  });

  it('sem registro e antes do horário, fica pendente', () => {
    expect(describeOccurrenceResponse(ocorrencia(), undefined, '2026-12-16T10:00:00.000Z')).toEqual({ kind: 'pending' });
  });

  it('sem registro e exatamente no horário, fica pendente (acabou de chegar)', () => {
    expect(describeOccurrenceResponse(ocorrencia(), undefined, '2026-12-16T11:00:00.000Z')).toEqual({ kind: 'pending' });
  });

  it('sem registro e horas depois do horário, mostra "sem resposta registrada" (no_response)', () => {
    expect(describeOccurrenceResponse(ocorrencia(), undefined, '2026-12-16T20:00:00.000Z')).toEqual({
      kind: 'no_response',
    });
  });

  it('sem registro no dia seguinte, continua no_response e nunca vira not_taken', () => {
    const r = describeOccurrenceResponse(ocorrencia(), undefined, '2026-12-17T15:00:00.000Z');
    expect(r).toEqual({ kind: 'no_response' });
    expect(r).not.toEqual({ kind: 'answered', status: 'not_taken' });
  });

  it('não altera a ocorrência nem o registro recebidos (nada é gravado)', () => {
    const occ = ocorrencia();
    const log = registro('taken');
    const occCopia = structuredClone(occ);
    const logCopia = structuredClone(log);
    describeOccurrenceResponse(occ, log, '2026-12-16T20:00:00.000Z');
    describeOccurrenceResponse(occ, undefined, '2026-12-16T20:00:00.000Z');
    expect(occ).toEqual(occCopia);
    expect(log).toEqual(logCopia);
  });
});
