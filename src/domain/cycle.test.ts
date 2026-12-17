import { describe, expect, it } from 'vitest';
import * as cycleModule from './cycle';
import { CYCLE_CONSENT_VERSION, CYCLE_SYMPTOMS, sortCycleEntries, validateCycleEntry, type CycleEntry } from './cycle';

let seq = 0;
function registro(extra: Partial<CycleEntry> = {}): CycleEntry {
  seq += 1;
  return {
    id: `ciclo-${seq}`,
    entryType: 'daily_log',
    occurredOn: '2026-12-10',
    symptoms: ['cramps', 'fatigue'],
    energyLevel: 3,
    notes: 'Dia tranquilo',
    createdAtUtc: '2026-12-10T12:00:00.000Z',
    ...extra,
  };
}

/** Contorna o tipo para simular dado inválido vindo da UI ou de um backup. */
function invalido(extra: Record<string, unknown>): CycleEntry {
  return { ...registro(), ...extra } as unknown as CycleEntry;
}

describe('Ciclo: lista fechada e versão do consentimento', () => {
  it('a lista de sintomas é fechada e sem repetições', () => {
    expect(CYCLE_SYMPTOMS.length).toBeGreaterThan(0);
    expect(new Set(CYCLE_SYMPTOMS).size).toBe(CYCLE_SYMPTOMS.length);
  });

  it('o texto do consentimento tem versão declarada', () => {
    expect(CYCLE_CONSENT_VERSION).toMatch(/\S/);
  });
});

describe('validateCycleEntry', () => {
  it('aceita início do sangramento sem sintomas, energia nem observação', () => {
    const entrada = registro({ entryType: 'bleeding_start', symptoms: [] });
    delete entrada.energyLevel;
    delete entrada.notes;

    expect(validateCycleEntry(entrada)).toEqual({ ok: true });
  });

  it('aceita registro diário com sintomas da lista, energia e observação', () => {
    expect(validateCycleEntry(registro())).toEqual({ ok: true });
  });

  it('aceita todos os sintomas da lista ao mesmo tempo', () => {
    expect(validateCycleEntry(registro({ symptoms: [...CYCLE_SYMPTOMS] }))).toEqual({ ok: true });
  });

  it('aceita energia em cada valor de 1 a 5', () => {
    for (const energyLevel of [1, 2, 3, 4, 5] as const) {
      expect(validateCycleEntry(registro({ energyLevel }))).toEqual({ ok: true });
    }
  });

  it('recusa energia 0', () => {
    expect(validateCycleEntry(invalido({ energyLevel: 0 })).ok).toBe(false);
  });

  it('recusa energia 6', () => {
    expect(validateCycleEntry(invalido({ energyLevel: 6 })).ok).toBe(false);
  });

  it('recusa energia fracionária', () => {
    expect(validateCycleEntry(invalido({ energyLevel: 2.5 })).ok).toBe(false);
  });

  it('recusa sintoma fora da lista', () => {
    expect(validateCycleEntry(invalido({ symptoms: ['cramps', 'enxaqueca_inventada'] })).ok).toBe(false);
  });

  it('recusa tipo de registro desconhecido', () => {
    expect(validateCycleEntry(invalido({ entryType: 'ovulation' })).ok).toBe(false);
  });

  it('recusa data fora do formato AAAA-MM-DD', () => {
    expect(validateCycleEntry(invalido({ occurredOn: '10/12/2026' })).ok).toBe(false);
  });

  it('recusa data que não existe no calendário', () => {
    expect(validateCycleEntry(invalido({ occurredOn: '2026-02-30' })).ok).toBe(false);
  });

  it('a recusa traz ao menos uma mensagem de erro', () => {
    const resultado = validateCycleEntry(invalido({ energyLevel: 9 }));

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.errors.length).toBeGreaterThan(0);
  });
});

describe('sortCycleEntries', () => {
  it('ordena pela data do registro, mais recente primeiro', () => {
    const antigo = registro({ occurredOn: '2026-11-20' });
    const recente = registro({ occurredOn: '2026-12-12' });
    const meio = registro({ occurredOn: '2026-12-01' });

    expect(sortCycleEntries([antigo, recente, meio]).map((e) => e.id)).toEqual([recente.id, meio.id, antigo.id]);
  });

  it('no mesmo dia, o criado por último vem primeiro', () => {
    const primeiro = registro({ occurredOn: '2026-12-10', createdAtUtc: '2026-12-10T08:00:00.000Z' });
    const segundo = registro({ occurredOn: '2026-12-10', createdAtUtc: '2026-12-10T20:00:00.000Z' });

    expect(sortCycleEntries([primeiro, segundo]).map((e) => e.id)).toEqual([segundo.id, primeiro.id]);
  });

  it('não altera a lista recebida', () => {
    const lista = [registro({ occurredOn: '2026-11-01' }), registro({ occurredOn: '2026-12-01' })];
    const ids = lista.map((e) => e.id);

    sortCycleEntries(lista);

    expect(lista.map((e) => e.id)).toEqual(ids);
  });
});

describe('Ciclo: sem previsão', () => {
  it('o módulo não expõe nenhuma função de fase, ovulação ou previsão', () => {
    const nomes = Object.keys(cycleModule);

    expect(nomes.filter((n) => /phase|ovul|predict|fertil|forecast|fase|previs/i.test(n))).toEqual([]);
  });
});
