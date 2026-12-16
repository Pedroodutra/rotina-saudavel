// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { MedicationsScreen } from './medications';

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;
const REMEDIO = 'Vitamina D';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-remedios-review-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

function digitar(dentro: HTMLElement, rotulo: RegExp, valor: string): void {
  const campo = within(dentro).getByLabelText(rotulo);
  fireEvent.input(campo, { target: { value: valor } });
  fireEvent.change(campo, { target: { value: valor } });
}

describe('MedicationsScreen — editar datas (T-011)', () => {
  it('apagar Início e Fim e salvar remove as datas do plano e da recorrência', async () => {
    await data.medication.create(
      { name: REMEDIO, instructions: '1 cápsula', startsOn: '2026-12-20', endsOn: '2026-12-31' },
      { type: 'daily', times: ['08:00'] },
      HOJE,
    );
    render(<MedicationsScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`editar ${REMEDIO}`, 'i') }));
    const form = await screen.findByRole('form', { name: new RegExp(`editar ${REMEDIO}`, 'i') });
    digitar(form, /início/i, '');
    digitar(form, /fim/i, '');
    fireEvent.click(within(form).getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const [ativo] = await data.medication.listActive();
      expect(ativo?.plan.startsOn).toBeUndefined();
      expect(ativo?.plan.endsOn).toBeUndefined();
      expect(ativo?.plan.revision).toBe(1);
      expect(ativo?.recurrence.endDate).toBeUndefined();
      expect(ativo?.recurrence.anchorDate).toBe(HOJE);
    });
  });
});
