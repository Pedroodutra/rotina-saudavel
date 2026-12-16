// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { WaterScreen } from './water';

const AGORA = localToUtc('2026-12-16', '12:00', deviceTimeZone()).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-agua-review-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

async function intervalo(): Promise<HTMLElement> {
  return screen.findByLabelText(/intervalo/i);
}

describe('WaterScreen — quando mostrar os erros da janela (T-011)', () => {
  it('só digitar (input) não mostra o alerta', async () => {
    render(<WaterScreen data={data} />);
    fireEvent.input(await intervalo(), { target: { value: '1' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ao sair do campo (blur), o alerta aparece', async () => {
    render(<WaterScreen data={data} />);
    const campo = await intervalo();
    fireEvent.input(campo, { target: { value: '10' } });
    fireEvent.blur(campo);
    expect((await screen.findByRole('alert')).textContent).toMatch(/15 minutos/i);
  });

  it('ao tentar salvar, o alerta aparece e nada é gravado', async () => {
    render(<WaterScreen data={data} />);
    fireEvent.input(await intervalo(), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/15 minutos/i);
    expect(await data.water.getConfig()).toBeUndefined();
  });

  it('depois de corrigir, o alerta some', async () => {
    render(<WaterScreen data={data} />);
    const campo = await intervalo();
    fireEvent.input(campo, { target: { value: '10' } });
    fireEvent.blur(campo);
    await screen.findByRole('alert');
    fireEvent.input(campo, { target: { value: '30' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
