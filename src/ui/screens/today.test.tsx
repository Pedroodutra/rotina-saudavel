// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { expandPlan } from '../../domain/recurrence';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { MedicationLogStatus } from '../../domain/medication';
import type { TrainingPlan } from '../../domain/training/types';
import type { Occurrence } from '../../domain/types';
import { TodayScreen } from './today';

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;
const REMEDIO = 'Vitamina D';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-hoje-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

/** Água 09:00, 10:00 e 11:00, 250 ml por lembrete. */
async function configurarAgua(): Promise<void> {
  await data.water.saveConfig(
    { start: '09:00', end: '11:00', intervalMinutes: 60 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500] },
    FUSO,
    HOJE,
  );
}

/** Remédio às 08:00 (já passou) e às 20:00 (ainda não chegou). */
async function cadastrarRemedio(): Promise<void> {
  await data.medication.create({ name: REMEDIO, instructions: '1 cápsula com água' }, { type: 'daily', times: ['08:00', '20:00'] }, HOJE);
}

async function ocorrenciaDeAgua(hora: string): Promise<Occurrence> {
  const config = await data.water.getConfig();
  if (!config) throw new Error('água não configurada');
  const ocorrencia = expandPlan(config.plan, HOJE, HOJE).find((o) => o.localTime === hora);
  if (!ocorrencia) throw new Error(`sem lembrete às ${hora}`);
  return ocorrencia;
}

/** Item da linha do tempo que contém todos os textos dados. */
function itemAgora(...textos: string[]): HTMLElement {
  const lista = screen.getByRole('list', { name: /linha do tempo/i });
  const item = within(lista)
    .getAllByRole('listitem')
    .find((li) => textos.every((t) => li.textContent?.includes(t)));
  if (!item) throw new Error(`nenhum item com ${textos.join(' + ')}`);
  return item;
}

/** Espera o item aparecer (a tela carrega do IndexedDB). */
function itemCom(...textos: string[]): Promise<HTMLElement> {
  return waitFor(() => itemAgora(...textos));
}

describe('TodayScreen — linha do tempo (H6)', () => {
  it('mostra os lembretes de água do dia em ordem de horário', async () => {
    await configurarAgua();
    render(<TodayScreen data={data} />);

    const lista = await screen.findByRole('list', { name: /linha do tempo/i });
    await waitFor(() => {
      const textos = within(lista).getAllByRole('listitem').map((li) => li.textContent ?? '');
      const horas = textos.map((t) => /\d{2}:\d{2}/.exec(t)?.[0]);
      expect(horas).toEqual(['09:00', '10:00', '11:00']);
    });
  });

  it('intercala água e medicamentos pelo horário', async () => {
    await configurarAgua();
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const lista = await screen.findByRole('list', { name: /linha do tempo/i });
    await waitFor(() => {
      const horas = within(lista)
        .getAllByRole('listitem')
        .map((li) => /\d{2}:\d{2}/.exec(li.textContent ?? '')?.[0]);
      expect(horas).toEqual(['08:00', '09:00', '10:00', '11:00', '20:00']);
    });
  });
});

describe('TodayScreen — água', () => {
  it('registrar água num lembrete grava a quantidade sugerida ligada àquele lembrete', async () => {
    await configurarAgua();
    render(<TodayScreen data={data} />);

    const item = await itemCom('10:00');
    fireEvent.click(within(item).getByRole('button', { name: /registrar 250 ml/i }));

    const esperado = await ocorrenciaDeAgua('10:00');
    await waitFor(async () => {
      const logs = await db.waterLogs.toArray();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ amountMl: 250, source: 'reminder', occurrenceKey: esperado.occurrenceKey });
    });
  });

  it('lembrete já registrado aparece como registrado e sem botão de registrar', async () => {
    await configurarAgua();
    const ocorrencia = await ocorrenciaDeAgua('09:00');
    await data.water.addLog({
      amountMl: 250,
      occurredAtUtc: AGORA,
      timeZoneId: FUSO,
      source: 'reminder',
      occurrenceKey: ocorrencia.occurrenceKey,
    });
    render(<TodayScreen data={data} />);

    const item = await itemCom('09:00', 'Registrado');
    expect(within(item).queryByRole('button', { name: /registrar/i })).toBeNull();
  });
});

describe('TodayScreen — medicamentos (H4/H6)', () => {
  it('dose passada sem registro mostra "sem resposta registrada"', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const item = await itemCom('08:00', REMEDIO);
    expect(item.textContent).toMatch(/sem resposta registrada/i);
  });

  it('nunca mostra "dose perdida"', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    await itemCom('08:00', REMEDIO);
    expect(document.body.textContent).not.toMatch(/perdid/i);
  });

  it('dose que ainda não chegou não mostra "sem resposta registrada"', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const item = await itemCom('20:00', REMEDIO);
    expect(item.textContent).not.toMatch(/sem resposta registrada/i);
  });

  it('abrir a tela não grava nada automaticamente', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    await itemCom('08:00', REMEDIO);
    expect(await db.medicationLogs.count()).toBe(0);
  });

  it.each<[string, MedicationLogStatus]>([
    ['Tomei', 'taken'],
    ['Tomei com atraso', 'taken_late'],
    ['Não tomei', 'not_taken'],
  ])('tocar "%s" grava a dose como %s', async (rotulo, status) => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const item = await itemCom('08:00', REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: rotulo }));

    await waitFor(async () => {
      const logs = await db.medicationLogs.toArray();
      expect(logs).toHaveLength(1);
      expect(logs[0]?.status).toBe(status);
    });
  });

  it('depois de responder, a dose some de "sem resposta registrada" e perde os botões', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const item = await itemCom('08:00', REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: 'Tomei' }));

    await waitFor(() => {
      const atualizado = itemAgora('08:00', REMEDIO);
      expect(atualizado.textContent).not.toMatch(/sem resposta registrada/i);
      expect(within(atualizado).queryByRole('button', { name: 'Tomei' })).toBeNull();
    });
  });

  it('marcar "Não tomei" nunca sugere dobrar a próxima dose', async () => {
    await cadastrarRemedio();
    render(<TodayScreen data={data} />);

    const item = await itemCom('08:00', REMEDIO);
    fireEvent.click(within(item).getByRole('button', { name: 'Não tomei' }));

    await waitFor(async () => expect(await db.medicationLogs.count()).toBe(1));
    expect(document.body.textContent).not.toMatch(/dobr|dose dupla|em dobro/i);
  });
});

describe('TodayScreen — treino', () => {
  it('mostra o próximo treino com o botão "Abrir treino"', async () => {
    const plano: TrainingPlan = {
      id: 'plano-ab',
      name: 'AB',
      revision: 1,
      days: [
        { id: 'dia-a', label: 'Treino A', exercises: [] },
        { id: 'dia-b', label: 'Treino B', exercises: [] },
      ],
      allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
      isActive: true,
    };
    await data.training.savePlan(plano);
    render(<TodayScreen data={data} />);

    const item = await itemCom('Treino A');
    expect(within(item).getByRole('button', { name: /abrir treino/i })).toBeTruthy();
    expect(document.body.textContent).not.toContain('Treino B');
  });
});
