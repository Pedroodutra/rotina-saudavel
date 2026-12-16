import { describe, expect, it } from 'vitest';
import { reviseMedicationPlan, type MedicationPlan } from './medication';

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

describe('reviseMedicationPlan — remover datas (T-011)', () => {
  it('endsOn null remove o fim do plano sem criar revisão', () => {
    const revisado = reviseMedicationPlan(plano({ startsOn: '2026-12-01', endsOn: '2026-12-31' }), { endsOn: null });
    expect('endsOn' in revisado).toBe(false);
    expect(revisado.startsOn).toBe('2026-12-01');
    expect(revisado.revision).toBe(1);
  });

  it('startsOn null remove o início do plano sem criar revisão', () => {
    const revisado = reviseMedicationPlan(plano({ startsOn: '2026-12-20', endsOn: '2026-12-31' }), { startsOn: null });
    expect('startsOn' in revisado).toBe(false);
    expect(revisado.endsOn).toBe('2026-12-31');
    expect(revisado.revision).toBe(1);
  });

  it('null em plano sem data não muda nada', () => {
    expect(reviseMedicationPlan(plano(), { startsOn: null, endsOn: null })).toEqual(plano());
  });

  it('campo ausente continua significando "não mexer"', () => {
    const original = plano({ startsOn: '2026-12-01', endsOn: '2026-12-31' });
    expect(reviseMedicationPlan(original, { name: 'Vitamina D' })).toEqual(original);
  });

  it('remover datas junto com mudança de nome incrementa a revisão uma vez', () => {
    const revisado = reviseMedicationPlan(plano({ endsOn: '2026-12-31' }), { name: 'Vitamina D3', endsOn: null });
    expect(revisado.revision).toBe(2);
    expect(revisado.endsOn).toBeUndefined();
  });

  it('não altera o plano original', () => {
    const original = plano({ endsOn: '2026-12-31' });
    reviseMedicationPlan(original, { endsOn: null });
    expect(original.endsOn).toBe('2026-12-31');
  });
});
