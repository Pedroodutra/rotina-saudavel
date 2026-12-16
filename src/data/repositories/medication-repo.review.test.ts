import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { expandPlan } from '../../domain/recurrence';
import type { RecurrenceRule } from '../../domain/types';
import { MedicationRepository } from './medication-repo';

const HOJE = '2026-12-16';
const DIARIO: RecurrenceRule = { type: 'daily', times: ['08:00'] };

let db: RotinaDB;
let repo: MedicationRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-medicamento-review-${crypto.randomUUID()}`);
  const cipher = new FieldCipher(db);
  await cipher.init();
  repo = new MedicationRepository(db, cipher);
});

afterEach(async () => {
  await db.delete();
});

async function recorrencia(id: string) {
  const r = await db.recurrencePlans.get(id);
  if (!r) throw new Error('recorrência não encontrada');
  return r;
}

describe('MedicationRepository.update — remover datas (T-011)', () => {
  it('apagar o Fim remove endsOn do plano e endDate da recorrência, sem nova revisão', async () => {
    const plan = await repo.create({ name: 'Remédio', instructions: '', endsOn: '2026-12-31' }, DIARIO, HOJE);
    expect((await recorrencia(plan.recurrencePlanId)).endDate).toBe('2026-12-31');

    const revisado = await repo.update(plan.id, { startsOn: null, endsOn: null }, DIARIO, HOJE);

    expect(revisado.endsOn).toBeUndefined();
    expect(revisado.revision).toBe(1);
    const r = await recorrencia(plan.recurrencePlanId);
    expect('endDate' in r).toBe(false);
    const [ativo] = await repo.listActive();
    expect(ativo?.plan.endsOn).toBeUndefined();
    // Sem fim, a ocorrência de janeiro passa a existir.
    expect(expandPlan(r, '2027-01-10', '2027-01-10')).toHaveLength(1);
  });

  it('apagar um Início futuro faz a recorrência valer a partir de hoje', async () => {
    const plan = await repo.create({ name: 'Remédio', instructions: '', startsOn: '2026-12-20' }, DIARIO, HOJE);

    const revisado = await repo.update(plan.id, { startsOn: null }, undefined, HOJE);

    expect(revisado.startsOn).toBeUndefined();
    expect(revisado.revision).toBe(1);
    const r = await recorrencia(plan.recurrencePlanId);
    expect(r.anchorDate).toBe(HOJE);
    expect(expandPlan(r, HOJE, HOJE)).toHaveLength(1);
  });

  it('apagar um Início que já passou mantém a âncora (não muda a fase de "a cada N dias")', async () => {
    const aCada3: RecurrenceRule = { type: 'interval_days', everyDays: 3, times: ['08:00'] };
    const plan = await repo.create({ name: 'Remédio', instructions: '', startsOn: '2026-12-01' }, aCada3, '2026-12-01');

    await repo.update(plan.id, { startsOn: null }, aCada3, HOJE);

    expect((await recorrencia(plan.recurrencePlanId)).anchorDate).toBe('2026-12-01');
  });

  it('sem `today`, usa a data de hoje no fuso da recorrência', async () => {
    const plan = await repo.create({ name: 'Remédio', instructions: '', startsOn: '2999-01-01' }, DIARIO, HOJE);

    await repo.update(plan.id, { startsOn: null });

    const r = await recorrencia(plan.recurrencePlanId);
    expect(r.anchorDate < '2999-01-01').toBe(true);
    expect(r.anchorDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('trocar as datas atualiza a recorrência sem nova revisão', async () => {
    const plan = await repo.create({ name: 'Remédio', instructions: '', endsOn: '2026-12-31' }, DIARIO, HOJE);

    const revisado = await repo.update(plan.id, { startsOn: '2026-12-18', endsOn: '2027-01-15' }, DIARIO, HOJE);

    expect(revisado.revision).toBe(1);
    const r = await recorrencia(plan.recurrencePlanId);
    expect(r.anchorDate).toBe('2026-12-18');
    expect(r.endDate).toBe('2027-01-15');
  });

  it('alterações sem datas (undefined) mantêm início e fim', async () => {
    const plan = await repo.create(
      { name: 'Remédio', instructions: '', startsOn: '2026-12-18', endsOn: '2026-12-31' },
      DIARIO,
      HOJE,
    );

    const revisado = await repo.update(plan.id, { instructions: 'Com água' });

    expect(revisado).toMatchObject({ startsOn: '2026-12-18', endsOn: '2026-12-31', revision: 2 });
    const r = await recorrencia(plan.recurrencePlanId);
    expect(r).toMatchObject({ anchorDate: '2026-12-18', endDate: '2026-12-31' });
  });
});
