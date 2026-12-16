import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { expandPlan } from '../../domain/recurrence';
import type { MedicationPlan } from '../../domain/medication';
import type { Occurrence, RecurrenceRule } from '../../domain/types';
import { MedicationRepository } from './medication-repo';

const HOJE = '2026-12-16';
const AGORA = '2026-12-16T11:05:00.000Z';
const NOME = 'Losartana Teste';
const INSTRUCAO = 'Tomar com água após o café';
const DUAS_VEZES: RecurrenceRule = { type: 'daily', times: ['08:00', '20:00'] };

let db: RotinaDB;
let cipher: FieldCipher;
let repo: MedicationRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-medicamento-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  repo = new MedicationRepository(db, cipher);
});

afterEach(async () => {
  await db.delete();
});

async function criar(): Promise<MedicationPlan> {
  return repo.create({ name: NOME, instructions: INSTRUCAO }, DUAS_VEZES, HOJE);
}

async function primeiraOcorrencia(plan: MedicationPlan): Promise<Occurrence> {
  const recorrencia = await db.recurrencePlans.get(plan.recurrencePlanId);
  if (!recorrencia) throw new Error('recorrência não encontrada');
  const [ocorrencia] = expandPlan(recorrencia, HOJE, HOJE);
  if (!ocorrencia) throw new Error('sem ocorrência no dia');
  return ocorrencia;
}

describe('MedicationRepository: cadastro', () => {
  it('create devolve o plano na revisão 1 com o texto informado', async () => {
    const plan = await criar();

    expect(plan).toMatchObject({ name: NOME, instructions: INSTRUCAO, revision: 1 });
    expect(plan.id).toEqual(expect.any(String));
  });

  it('create grava o plano e a recorrência de medicamento ligados entre si', async () => {
    const plan = await criar();

    const recorrencia = await db.recurrencePlans.get(plan.recurrencePlanId);
    expect(recorrencia).toMatchObject({ moduleType: 'medication', rule: DUAS_VEZES, anchorDate: HOJE, enabled: true });
  });

  it('início e fim informados viram âncora e fim da recorrência', async () => {
    const plan = await repo.create(
      { name: NOME, instructions: INSTRUCAO, startsOn: '2026-12-20', endsOn: '2027-01-20' },
      DUAS_VEZES,
      HOJE,
    );

    const recorrencia = await db.recurrencePlans.get(plan.recurrencePlanId);
    expect(recorrencia?.anchorDate).toBe('2026-12-20');
    expect(recorrencia?.endDate).toBe('2027-01-20');
  });

  it('listActive devolve o plano decifrado junto com a recorrência', async () => {
    const plan = await criar();

    const ativos = await repo.listActive();

    expect(ativos).toHaveLength(1);
    expect(ativos[0]?.plan).toMatchObject({ id: plan.id, name: NOME, instructions: INSTRUCAO });
    expect(ativos[0]?.recurrence.id).toBe(plan.recurrencePlanId);
  });

  it('nome vazio é recusado e nada é gravado', async () => {
    await expect(repo.create({ name: '  ', instructions: INSTRUCAO }, DUAS_VEZES, HOJE)).rejects.not.toThrow('não implementado');

    expect(await db.medicationPlans.count()).toBe(0);
    expect(await db.recurrencePlans.count()).toBe(0);
  });

  it('regra de recorrência inválida é recusada e nada é gravado', async () => {
    await expect(
      repo.create({ name: NOME, instructions: INSTRUCAO }, { type: 'daily', times: ['25:00'] }, HOJE),
    ).rejects.not.toThrow('não implementado');

    expect(await db.medicationPlans.count()).toBe(0);
    expect(await db.recurrencePlans.count()).toBe(0);
  });

  it('plano e recorrência são gravados na mesma transação: falha no plano não deixa recorrência solta', async () => {
    db.medicationPlans.hook('creating', () => {
      throw new Error('falha injetada');
    });

    await expect(criar()).rejects.toThrow('falha injetada');

    expect(await db.recurrencePlans.count()).toBe(0);
    expect(await db.medicationPlans.count()).toBe(0);
  });

  it('archive tira o plano da lista de ativos e guarda a data', async () => {
    const plan = await criar();

    await repo.archive(plan.id, AGORA);

    expect(await repo.listActive()).toEqual([]);
    expect((await db.medicationPlans.get(plan.id))?.archivedAt).toBe(AGORA);
  });
});

describe('MedicationRepository: cifra no IndexedDB', () => {
  it('a tabela crua de planos não contém nome nem instrução em texto puro', async () => {
    await criar();

    const cru = JSON.stringify(await db.table('medicationPlans').toArray());
    expect(cru).not.toContain(NOME);
    expect(cru).not.toContain(INSTRUCAO);
  });

  it('os campos cifrados do plano decifram para o texto original', async () => {
    const plan = await criar();

    const registro = await db.medicationPlans.get(plan.id);
    if (!registro) throw new Error('plano não encontrado');
    expect(await cipher.decrypt(registro.nameEnc)).toBe(NOME);
    expect(await cipher.decrypt(registro.instructionsEnc)).toBe(INSTRUCAO);
  });

  it('a tabela crua de registros não contém os snapshots em texto puro', async () => {
    const plan = await criar();
    await repo.record(await primeiraOcorrencia(plan), 'taken', AGORA);

    const cru = JSON.stringify(await db.table('medicationLogs').toArray());
    expect(cru).not.toContain(NOME);
    expect(cru).not.toContain(INSTRUCAO);
  });
});

describe('MedicationRepository: registros', () => {
  it('record grava o fato com snapshot do plano e da ocorrência', async () => {
    const plan = await criar();
    const ocorrencia = await primeiraOcorrencia(plan);

    const log = await repo.record(ocorrencia, 'taken', AGORA);

    expect(log).toMatchObject({
      medicationPlanId: plan.id,
      occurrenceKey: ocorrencia.occurrenceKey,
      status: 'taken',
      nameSnapshot: NOME,
      instructionsSnapshot: INSTRUCAO,
      scheduledAtSnapshot: ocorrencia.scheduledAtUtc,
      planRevisionSnapshot: 1,
      recordedAtUtc: AGORA,
    });
  });

  it('duplo toque na mesma ocorrência grava um único registro e devolve o primeiro', async () => {
    const plan = await criar();
    const ocorrencia = await primeiraOcorrencia(plan);

    const primeiro = await repo.record(ocorrencia, 'taken', AGORA);
    const segundo = await repo.record(ocorrencia, 'not_taken', '2026-12-16T11:05:01.000Z');

    expect(await db.medicationLogs.count()).toBe(1);
    expect(segundo.id).toBe(primeiro.id);
    expect(segundo.status).toBe('taken');
  });

  it('dois registros simultâneos da mesma ocorrência resultam em um só', async () => {
    const plan = await criar();
    const ocorrencia = await primeiraOcorrencia(plan);

    const [a, b] = await Promise.all([repo.record(ocorrencia, 'taken', AGORA), repo.record(ocorrencia, 'taken', AGORA)]);

    expect(await db.medicationLogs.count()).toBe(1);
    expect(a.id).toBe(b.id);
  });

  it('logsBetween devolve os registros decifrados dentro do intervalo', async () => {
    const plan = await criar();
    const log = await repo.record(await primeiraOcorrencia(plan), 'taken_late', AGORA);

    const logs = await repo.logsBetween('2026-12-16T00:00:00.000Z', '2026-12-17T00:00:00.000Z');
    const fora = await repo.logsBetween('2026-12-17T00:00:00.000Z', '2026-12-18T00:00:00.000Z');

    expect(logs).toEqual([log]);
    expect(fora).toEqual([]);
  });
});

describe('MedicationRepository: edição', () => {
  it('editar nome ou instrução cria nova revisão visível na lista de ativos', async () => {
    const plan = await criar();

    const revisado = await repo.update(plan.id, { instructions: 'Tomar em jejum' });

    expect(revisado.revision).toBe(2);
    const [ativo] = await repo.listActive();
    expect(ativo?.plan).toMatchObject({ id: plan.id, instructions: 'Tomar em jejum', revision: 2 });
  });

  it('registros anteriores à edição mantêm o snapshot da revisão antiga', async () => {
    const plan = await criar();
    await repo.record(await primeiraOcorrencia(plan), 'taken', AGORA);

    await repo.update(plan.id, { name: 'Outro nome', instructions: 'Tomar em jejum' });

    const [antigo] = await repo.logsBetween('2026-12-16T00:00:00.000Z', '2026-12-17T00:00:00.000Z');
    expect(antigo).toMatchObject({ nameSnapshot: NOME, instructionsSnapshot: INSTRUCAO, planRevisionSnapshot: 1 });
  });

  it('o texto editado também fica cifrado na tabela crua', async () => {
    const plan = await criar();

    await repo.update(plan.id, { instructions: 'Tomar em jejum' });

    expect(JSON.stringify(await db.table('medicationPlans').toArray())).not.toContain('Tomar em jejum');
  });

  it('editar com nova regra atualiza a recorrência do plano', async () => {
    const plan = await criar();
    const novaRegra: RecurrenceRule = { type: 'weekly_days', days: [1, 3, 5], times: ['09:00'] };

    await repo.update(plan.id, {}, novaRegra);

    expect((await db.recurrencePlans.get(plan.recurrencePlanId))?.rule).toEqual(novaRegra);
  });
});
