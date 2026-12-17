import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expandPlan } from '../../domain/recurrence';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from '../../domain/types';
import { createDataLayer, type DataLayer } from '..';
import { RotinaDB } from '../db';

/** Revisão 3 (Sentinela): o repositório preenche `answered`; remédio respondido sai de "Faltam". */

const SP: TimeZoneId = 'America/Sao_Paulo';
const DIA: LocalDate = '2026-12-17';

function sp(hhmm: LocalTime): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 17, (h ?? 0) + 3, m ?? 0)).toISOString();
}

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-resumo-r3-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
});

afterEach(async () => {
  await db.delete();
  await data.eventQueue.delete();
});

describe('DaySummaryRepository: remédios respondidos (revisão 3)', () => {
  it('1 tomado e 1 não tomado: "Remédios 1 de 2" e sem remédio em "Faltam"', async () => {
    const a = await data.medication.create({ name: 'Remédio A', instructions: '' }, { type: 'daily', times: ['08:00'] }, '2026-12-01');
    const b = await data.medication.create({ name: 'Remédio B', instructions: '' }, { type: 'daily', times: ['09:00'] }, '2026-12-01');
    const ativos = await data.medication.listActive();
    const ocorrencia = (id: string) => {
      const rec = ativos.find((x) => x.plan.id === id)?.recurrence;
      if (!rec) throw new Error('sem recorrência');
      const [o] = expandPlan(rec, DIA, DIA);
      if (!o) throw new Error('sem ocorrência');
      return o;
    };
    await data.medication.record(ocorrencia(a.id), 'taken', sp('08:05'));
    await data.medication.record(ocorrencia(b.id), 'not_taken', sp('09:05'));

    const s = await data.daySummary.summary(DIA, sp('12:00'));
    expect(s.items.find((i) => i.target === 'medications')?.label).toBe('Remédios 1 de 2');
    expect(s.pendingLine ?? '').not.toMatch(/remédio/);
  });
});
