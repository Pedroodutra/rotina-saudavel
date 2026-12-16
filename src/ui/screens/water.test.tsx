// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { WaterScreen } from './water';

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-agua-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

/** 09:00–11:00 a cada 60 min, 250 ml por lembrete, botões 150/250/500. */
async function configurarAgua(extra: { dailyGoalMl?: number } = {}): Promise<void> {
  await data.water.saveConfig(
    { start: '09:00', end: '11:00', intervalMinutes: 60 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500], ...extra },
    FUSO,
    HOJE,
  );
}

function digitar(rotulo: RegExp, valor: string): void {
  const campo = screen.getByLabelText(rotulo);
  fireEvent.input(campo, { target: { value: valor } });
  fireEvent.change(campo, { target: { value: valor } });
}

/** Espera o formulário carregar e preenche a janela. */
async function preencherJanela(inicio: string, fim: string, intervalo: string): Promise<void> {
  await screen.findByLabelText(/início/i);
  digitar(/início/i, inicio);
  digitar(/fim/i, fim);
  digitar(/intervalo/i, intervalo);
}

describe('WaterScreen — configuração da janela (H3)', () => {
  it('mostra "N lembretes por dia" e atualiza ao digitar', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:00', '60');
    expect(await screen.findByText(/15 lembretes por dia/i)).toBeTruthy();

    digitar(/intervalo/i, '120');
    expect(await screen.findByText(/8 lembretes por dia/i)).toBeTruthy();
  });

  it('não acrescenta o fim quando ele não cai num passo do intervalo', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:10', '60');
    expect(await screen.findByText(/15 lembretes por dia/i)).toBeTruthy();
  });

  it('salvar uma janela válida grava início, fim, intervalo e quantidade', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:00', '60');
    digitar(/quantidade por lembrete/i, '300');
    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      const config = await data.water.getConfig();
      expect(config?.plan.rule).toEqual({ type: 'daily_window', start: '08:00', end: '22:00', intervalMinutes: 60 });
      expect(config?.settings.suggestedAmountMl).toBe(300);
    });
  });

  it('intervalo menor que 15 minutos mostra erro e não salva', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:00', '10');
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/15 minutos/i);

    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(await data.water.getConfig()).toBeUndefined();
  });

  it('janela que cruza a meia-noite mostra erro e não salva', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('22:00', '06:00', '60');
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/meia-noite/i);

    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(await data.water.getConfig()).toBeUndefined();
  });

  it('janela inválida não quebra a tela: os campos continuam editáveis', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('22:00', '06:00', '60');
    await screen.findByRole('alert');

    digitar(/fim/i, '23:00');
    expect(await screen.findByText(/2 lembretes por dia/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('carrega a configuração já salva nos campos', async () => {
    await configurarAgua();
    render(<WaterScreen data={data} />);

    await waitFor(() => expect((screen.getByLabelText(/início/i) as HTMLInputElement).value).toBe('09:00'));
    expect((screen.getByLabelText(/fim/i) as HTMLInputElement).value).toBe('11:00');
    expect(screen.getByText(/3 lembretes por dia/i)).toBeTruthy();
  });
});

describe('WaterScreen — registro rápido e total (H3)', () => {
  it('mostra um botão de registro para cada valor configurado', async () => {
    await configurarAgua();
    render(<WaterScreen data={data} />);

    expect(await screen.findByRole('button', { name: /registrar 150 ml/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /registrar 250 ml/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /registrar 500 ml/i })).toBeTruthy();
  });

  it('os botões de registro rápido são configuráveis', async () => {
    await configurarAgua();
    render(<WaterScreen data={data} />);

    await screen.findByRole('button', { name: /registrar 150 ml/i });
    digitar(/registro rápido/i, '200, 400');
    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));

    await waitFor(async () => {
      expect((await data.water.getConfig())?.settings.quickAmountsMl).toEqual([200, 400]);
    });
    expect(await screen.findByRole('button', { name: /registrar 400 ml/i })).toBeTruthy();
  });

  it('tocar num botão rápido grava o consumo como registro rápido', async () => {
    await configurarAgua();
    render(<WaterScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /registrar 500 ml/i }));

    await waitFor(async () => {
      const logs = await db.waterLogs.toArray();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ amountMl: 500, source: 'quick_add' });
    });
  });

  it('mostra o total de hoje somando só os registros feitos', async () => {
    await configurarAgua();
    await data.water.addLog({ amountMl: 150, occurredAtUtc: AGORA, timeZoneId: FUSO, source: 'quick_add' });
    await data.water.addLog({ amountMl: 250, occurredAtUtc: AGORA, timeZoneId: FUSO, source: 'manual' });
    render(<WaterScreen data={data} />);

    const total = await screen.findByText(/total de hoje/i);
    await waitFor(() => expect(total.closest('section, div, p')?.textContent).toMatch(/400\s*ml/));
  });

  it('o total de hoje cresce depois de um registro rápido', async () => {
    await configurarAgua();
    render(<WaterScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /registrar 250 ml/i }));

    const total = await screen.findByText(/total de hoje/i);
    await waitFor(() => expect(total.closest('section, div, p')?.textContent).toMatch(/250\s*ml/));
  });
});

describe('WaterScreen — meta pessoal (H3)', () => {
  it('a meta diária é opcional: salvar sem meta não grava meta', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:00', '60');
    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));

    await waitFor(async () => expect(await data.water.getConfig()).toBeDefined());
    expect((await data.water.getConfig())?.settings.dailyGoalMl).toBeUndefined();
  });

  it('salvar com meta grava a meta pessoal', async () => {
    render(<WaterScreen data={data} />);

    await preencherJanela('08:00', '22:00', '60');
    digitar(/meta/i, '2000');
    fireEvent.click(screen.getByRole('button', { name: /salvar/i }));

    await waitFor(async () => expect((await data.water.getConfig())?.settings.dailyGoalMl).toBe(2000));
  });

  it('avisa que as necessidades de água variam de pessoa para pessoa', async () => {
    render(<WaterScreen data={data} />);

    await screen.findByLabelText(/meta/i);
    expect(document.body.textContent).toMatch(/necessidades.*variam/i);
  });
});
