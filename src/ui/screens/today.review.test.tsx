// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalTime } from '../../domain/types';
import { TRAINING_COMPLETED_XP, trainingRewardKey, XP_RULES_VERSION } from '../../domain/xp';
import { TodayScreen } from './today';

/**
 * Revisão da T-114 no Hoje (H14):
 * - Sessão de Foco ativa que já passou do horário-alvo (`needsExpiredConfirmation`) aparece
 *   como "Foco aguardando confirmação": sem cronômetro (o tempo não continua contando) e
 *   ainda com "Abrir Foco".
 * - Falha de um resumo (Foco, Alimentação, XP, Balanço) mostra um texto discreto
 *   "Não foi possível carregar o resumo de X." sem esconder o resto da tela.
 * - Sem XP, o nível continua oculto.
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-hoje-rev-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
});

function em(hora: LocalTime): string {
  return localToUtc(HOJE, hora, FUSO).utc;
}

async function iniciarFoco(inicio: LocalTime, minutos: number): Promise<void> {
  const plano = await data.focus.savePlan({ name: 'Leitura', targetDurationSeconds: minutos * 60, weekdays: [1, 3, 5] }, em('08:00'));
  await data.focus.start(plano.id, em(inicio), FUSO);
}

async function configurarAgua(): Promise<void> {
  await data.water.saveConfig(
    { start: '09:00', end: '11:00', intervalMinutes: 60 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500] },
    FUSO,
    HOJE,
  );
}

async function premiarTreino(): Promise<void> {
  await data.xp.award(
    {
      rewardKey: trainingRewardKey('occ-1'),
      module: 'training',
      activityRefId: 'plano-abc',
      sourceRef: 'sessao-1',
      localDate: HOJE,
      xpAmount: TRAINING_COMPLETED_XP,
      ruleId: XP_RULES_VERSION,
    },
    AGORA,
  );
}

async function esperarCarregar(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: /hoje/i });
  await waitFor(() => expect(screen.queryByText(/carregando/i)).toBeNull());
}

describe('TodayScreen — Foco vencido aguardando confirmação', () => {
  it('sessão que passou do horário-alvo aparece como "Foco aguardando confirmação", sem cronômetro', async () => {
    await iniciarFoco('11:00', 25); // alvo 11:25; agora 12:00
    const onOpenFocus = vi.fn();
    render(<TodayScreen data={data} onOpenFocus={onOpenFocus} />);

    const regiao = await screen.findByRole('region', { name: /foco aguardando confirmação/i });
    expect(within(regiao).getByText(/leitura/i)).toBeTruthy();
    expect(within(regiao).queryByRole('timer')).toBeNull();
    expect(screen.queryByRole('region', { name: /foco em andamento/i })).toBeNull();

    fireEvent.click(within(regiao).getByRole('button', { name: /^abrir foco$/i }));
    expect(onOpenFocus).toHaveBeenCalledTimes(1);
  });

  it('sessão dentro do horário-alvo continua "Foco em andamento" com cronômetro', async () => {
    await iniciarFoco('11:40', 60);
    render(<TodayScreen data={data} />);

    const regiao = await screen.findByRole('region', { name: /foco em andamento/i });
    expect(within(regiao).getByRole('timer')).toBeTruthy();
    expect(screen.queryByRole('region', { name: /aguardando confirmação/i })).toBeNull();
  });
});

describe('TodayScreen — falha de um resumo não quebra o resto', () => {
  it('falha no resumo de Alimentação: texto discreto, água e nível continuam', async () => {
    await configurarAgua();
    await premiarTreino();
    vi.spyOn(data.nutrition, 'totalsBetween').mockRejectedValue(new Error('falha'));
    render(<TodayScreen data={data} />);

    expect(await screen.findByText('Não foi possível carregar o resumo de Alimentação.')).toBeTruthy();
    expect(screen.getByText(/água registrada hoje/i)).toBeTruthy();
    expect(screen.getByText(/nível 1\b/i)).toBeTruthy();
    expect(screen.getByRole('list', { name: /linha do tempo/i })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('falha no resumo de Foco: texto discreto', async () => {
    vi.spyOn(data.focus, 'getOpenSession').mockRejectedValue(new Error('falha'));
    render(<TodayScreen data={data} />);

    expect(await screen.findByText('Não foi possível carregar o resumo de Foco.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('falha no resumo de XP: texto discreto, sem nível inventado', async () => {
    vi.spyOn(data.xp, 'summary').mockRejectedValue(new Error('falha'));
    render(<TodayScreen data={data} />);

    expect(await screen.findByText('Não foi possível carregar o resumo de XP.')).toBeTruthy();
    expect(screen.queryByText(/nível \d/i)).toBeNull();
  });

  it('falha no resumo do Balanço ligado: texto discreto', async () => {
    await data.energy.enable(AGORA);
    vi.spyOn(data.energy, 'calibration').mockRejectedValue(new Error('falha'));
    render(<TodayScreen data={data} />);

    expect(await screen.findByText('Não foi possível carregar o resumo de Balanço.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: /para melhorar a estimativa/i })).toBeNull();
  });

  it('sem falha e sem XP: nem aviso de resumo nem nível', async () => {
    await configurarAgua();
    render(<TodayScreen data={data} />);
    await esperarCarregar();

    expect(screen.queryByText(/não foi possível carregar o resumo/i)).toBeNull();
    expect(screen.queryByText(/nível \d/i)).toBeNull();
  });
});
