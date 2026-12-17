import { describe, expect, it } from 'vitest';
import { validateWeightLog, type WeightCondition, type WeightLog } from './energy';

/**
 * T-315 (H24): a condição da pesagem ("em jejum", "depois do treino", "outro
 * horário") é aceita na validação — a mesma função que confere o backup.
 * Ausente continua válido (pesagens antigas).
 */

const BASE: WeightLog = {
  id: 'p1',
  weightGrams: 78_400,
  recordedAtUtc: '2026-12-17T21:00:00.000Z',
  localDate: '2026-12-17',
  timeZoneId: 'America/Sao_Paulo',
  createdAtUtc: '2026-12-17T21:00:01.000Z',
};

describe('validateWeightLog com condição', () => {
  it.each(['fasting', 'post_workout', 'other'] as const)('aceita a condição "%s"', (condition) => {
    expect(validateWeightLog({ ...BASE, condition })).toEqual({ ok: true });
  });

  it('continua aceitando pesagem sem condição', () => {
    expect(validateWeightLog(BASE)).toEqual({ ok: true });
  });

  it('recusa condição fora da lista, com erro sobre a condição (não "campo desconhecido")', () => {
    const r = validateWeightLog({ ...BASE, condition: 'apos_almoco' as unknown as WeightCondition });
    expect(r.ok).toBe(false);
    const erros = r.ok ? [] : r.errors;
    expect(erros.join(' ')).toMatch(/condi[cç][aã]o/i);
    expect(erros.join(' ')).not.toMatch(/desconhecido/i);
  });

  it('recusa condição que não é texto', () => {
    const r = validateWeightLog({ ...BASE, condition: 1 as unknown as WeightCondition });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.errors.join(' ')).not.toMatch(/desconhecido/i);
  });

  it('continua recusando outros campos desconhecidos', () => {
    const r = validateWeightLog({ ...BASE, condition: 'fasting', humor: 'bom' } as unknown as WeightLog);
    expect(r.ok).toBe(false);
  });
});
