import { describe, expect, it } from 'vitest';
import { expandPlan, validateRule } from './recurrence';
import type { RecurrencePlan } from './types';

describe('validateRule — horário repetido', () => {
  it('rejeita daily com horário repetido', () => {
    const resultado = validateRule({ type: 'daily', times: ['08:00', '08:00'] });
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.errors).toContain('Horário repetido.');
  });

  it('expandPlan lança para daily com horário repetido', () => {
    const plano: RecurrencePlan = {
      id: 'p1',
      moduleType: 'medication',
      rule: { type: 'daily', times: ['08:00', '08:00'] },
      anchorDate: '2026-12-16',
      timeZoneId: 'America/Sao_Paulo',
      enabled: true,
    };
    expect(() => expandPlan(plano, '2026-12-16', '2026-12-17')).toThrow();
  });
});
