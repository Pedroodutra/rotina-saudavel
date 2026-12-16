// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { FocusPlan } from '../../domain/focus';
import type { Food } from '../../domain/nutrition';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalTime } from '../../domain/types';
import { TRAINING_COMPLETED_XP, trainingRewardKey, XP_RULES_VERSION } from '../../domain/xp';
import type { ScreenProps } from '../tabs';
import { TodayScreen } from './today';

/**
 * Contrato de UI do Hoje no corte 2 (T-114 / H14 + D-E4), fixado por estes testes:
 * - Prop opcional nova `onOpenFocus?: () => void` (além de `onOpenTraining`).
 * - Foco ativo (sessão aberta em `data.focus.getOpenSession()`): região (section com heading)
 *   "Foco em andamento" com o nome da atividade, um `role="timer"` com o tempo válido
 *   (mm:ss ou h:mm:ss) e o botão "Abrir Foco", que chama `onOpenFocus`.
 *   Sem sessão aberta, a região não aparece.
 * - Kcal informadas no dia (refeições de hoje): texto "Ingestão informada hoje" com o total
 *   no formato "N kcal". Sem refeição hoje, o texto não aparece.
 * - Nível atual (`data.xp.summary`): texto "Nível N". Sem nenhum XP, não aparece.
 * - Balanço ligado (`data.energy.isEnabled()`) com `dataNeeds` não vazio: região
 *   "Para melhorar a estimativa" com **só o primeiro** pedido, em texto neutro
 *   (sem "precisa", "deve", "urgente", "atrasado" nem "!"). Balanço desligado: não aparece.
 * - Nada disso entra na lista "Linha do tempo de hoje", que continua igual.
 */
type TodayTestProps = ScreenProps & { onOpenTraining?: () => void; onOpenFocus?: () => void };
const Tela = TodayScreen as ComponentType<TodayTestProps>;

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;
const MIN = 60;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-hoje-c2-${crypto.randomUUID()}`);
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

/** Água 09:00, 10:00 e 11:00, 250 ml por lembrete. */
async function configurarAgua(): Promise<void> {
  await data.water.saveConfig(
    { start: '09:00', end: '11:00', intervalMinutes: 60 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500] },
    FUSO,
    HOJE,
  );
}

async function criarPlanoDeFoco(nome = 'Leitura', minutos = 60): Promise<FocusPlan> {
  return data.focus.savePlan({ name: nome, targetDurationSeconds: minutos * MIN, weekdays: [1, 3, 5] }, em('08:00'));
}

/** Granola: 100 g = 250 kcal (valores redondos para o total ficar exato). */
async function cadastrarGranola(): Promise<Food> {
  return data.nutrition.saveFood(
    {
      id: crypto.randomUUID(),
      name: 'Granola',
      baseQuantityMilli: 100_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 250_000, proteinMg: 10_000, carbsMg: 40_000, fatMg: 5_000 },
    },
    AGORA,
  );
}

async function registrarRefeicao(dia: string, food: Food, quantidadeMilli: number): Promise<void> {
  const refeicao = await data.nutrition.createMeal(
    { mealType: 'breakfast', occurredAtUtc: localToUtc(dia, '08:00', FUSO).utc, timeZoneId: FUSO },
    AGORA,
  );
  await data.nutrition.addItem(refeicao.id, food.id, quantidadeMilli);
}

/** Três treinos premiados (120 XP) ⇒ nível 2 (limiar 100; nível 3 começa em 282). */
async function premiarTreinos(quantidade: number): Promise<void> {
  for (let i = 0; i < quantidade; i += 1) {
    await data.xp.award(
      {
        rewardKey: trainingRewardKey(`occ-${i}`),
        module: 'training',
        activityRefId: 'plano-abc',
        sourceRef: `sessao-${i}`,
        localDate: HOJE,
        xpAmount: TRAINING_COMPLETED_XP,
        ruleId: XP_RULES_VERSION,
      },
      AGORA,
    );
  }
}

/** Espera a tela terminar de carregar (o título da data aparece junto com a linha do tempo). */
async function esperarCarregar(): Promise<void> {
  await waitFor(() => expect(screen.queryByText(/carregando/i)).toBeNull());
}

const TEXTO_COM_COBRANCA = /precisa|deve|urgente|atrasad|!/i;

// ---------------------------------------------------------------------------
// Foco ativo
// ---------------------------------------------------------------------------

describe('TodayScreen — Foco ativo (H14)', () => {
  it('mostra o nome da atividade e o tempo válido do Foco em andamento', async () => {
    const plano = await criarPlanoDeFoco('Leitura');
    await data.focus.start(plano.id, em('11:40'), FUSO);
    render(<Tela data={data} />);

    const regiao = await screen.findByRole('region', { name: /foco em andamento/i });
    expect(within(regiao).getByText(/leitura/i)).toBeTruthy();
    await waitFor(() => expect(within(regiao).getByRole('timer').textContent).toMatch(/20:00/));
  });

  it('"Abrir Foco" chama onOpenFocus', async () => {
    const onOpenFocus = vi.fn();
    const plano = await criarPlanoDeFoco('Estudo');
    await data.focus.start(plano.id, em('11:50'), FUSO);
    render(<Tela data={data} onOpenFocus={onOpenFocus} />);

    const regiao = await screen.findByRole('region', { name: /foco em andamento/i });
    fireEvent.click(within(regiao).getByRole('button', { name: /^abrir foco$/i }));

    expect(onOpenFocus).toHaveBeenCalledTimes(1);
  });

  it('sem onOpenFocus, "Abrir Foco" não quebra a tela', async () => {
    const plano = await criarPlanoDeFoco('Estudo');
    await data.focus.start(plano.id, em('11:50'), FUSO);
    render(<Tela data={data} />);

    const regiao = await screen.findByRole('region', { name: /foco em andamento/i });
    fireEvent.click(within(regiao).getByRole('button', { name: /^abrir foco$/i }));

    expect(screen.getByRole('heading', { level: 1, name: /hoje/i })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sessão de Foco já encerrada não aparece como em andamento', async () => {
    const plano = await criarPlanoDeFoco('Leitura');
    const sessao = await data.focus.start(plano.id, em('10:00'), FUSO);
    await data.focus.finish(sessao.id, em('10:30'));
    await configurarAgua();
    render(<Tela data={data} />);

    await screen.findByRole('list', { name: /linha do tempo/i });
    expect(screen.queryByRole('region', { name: /foco em andamento/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /abrir foco/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Ingestão informada
// ---------------------------------------------------------------------------

describe('TodayScreen — kcal informadas no dia (H14)', () => {
  it('mostra o total de kcal informado hoje como "ingestão informada"', async () => {
    const granola = await cadastrarGranola();
    await registrarRefeicao(HOJE, granola, 200_000); // 500 kcal
    render(<Tela data={data} />);

    const rotulo = await screen.findByText(/ingestão informada hoje/i);
    const bloco = rotulo.closest('p, div, li, section') ?? rotulo;
    expect(bloco.textContent).toMatch(/500\s*kcal/);
  });

  it('conta só as refeições de hoje, não as de ontem', async () => {
    const granola = await cadastrarGranola();
    await registrarRefeicao(HOJE, granola, 100_000); // 250 kcal
    await registrarRefeicao('2026-12-15', granola, 400_000); // 1.000 kcal (ontem)
    render(<Tela data={data} />);

    const rotulo = await screen.findByText(/ingestão informada hoje/i);
    const bloco = rotulo.closest('p, div, li, section') ?? rotulo;
    expect(bloco.textContent).toMatch(/250\s*kcal/);
    expect(bloco.textContent).not.toMatch(/1\.?250|1\.?000/);
  });
});

// ---------------------------------------------------------------------------
// Nível
// ---------------------------------------------------------------------------

describe('TodayScreen — nível atual (H14)', () => {
  it('mostra o nível atual a partir do XP', async () => {
    await premiarTreinos(3); // 120 XP ⇒ nível 2
    render(<Tela data={data} />);

    expect(await screen.findByText(/nível 2\b/i)).toBeTruthy();
    expect(screen.queryByText(/nível 3\b/i)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Balanço: primeiro item de dataNeeds (D-E4)
// ---------------------------------------------------------------------------

describe('TodayScreen — o que falta para a estimativa (D-E4)', () => {
  it('com o Balanço ligado, mostra só o primeiro pedido, em texto neutro', async () => {
    await data.energy.enable(AGORA);
    // Sem medidas e sem pesagem: dataNeeds começa por "complete_profile", depois "weigh_in".
    const calibracao = await data.energy.calibration(HOJE);
    expect(calibracao.needs.map((n) => n.kind).slice(0, 2)).toEqual(['complete_profile', 'weigh_in']);
    render(<Tela data={data} />);

    const regiao = await screen.findByRole('region', { name: /para melhorar a estimativa/i });
    expect(regiao.textContent).toMatch(/medidas pessoais/i);
    // Só o primeiro: o pedido de pesagem (segundo da lista) não aparece.
    expect(regiao.textContent).not.toMatch(/registre o peso/i);
    expect(regiao.textContent).not.toMatch(/dias válidos/i);
    expect(within(regiao).queryAllByRole('listitem').length).toBeLessThanOrEqual(1);
    expect(regiao.textContent).not.toMatch(TEXTO_COM_COBRANCA);
  });

  it('com o Balanço desligado, não mostra nenhum pedido', async () => {
    await configurarAgua();
    render(<Tela data={data} />);

    await screen.findByRole('list', { name: /linha do tempo/i });
    expect(screen.queryByRole('region', { name: /para melhorar a estimativa/i })).toBeNull();
    expect(screen.queryByText(/medidas pessoais/i)).toBeNull();
  });

  it('Balanço desligado depois de ligado também não mostra pedido', async () => {
    await data.energy.enable(AGORA);
    await data.energy.disable();
    await configurarAgua();
    render(<Tela data={data} />);

    await screen.findByRole('list', { name: /linha do tempo/i });
    expect(screen.queryByRole('region', { name: /para melhorar a estimativa/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A linha do tempo não muda / sem dados novos fica como antes
// ---------------------------------------------------------------------------

describe('TodayScreen — linha do tempo intacta (H14)', () => {
  it('Foco, kcal, nível e pedido do Balanço ficam fora da linha do tempo', async () => {
    await configurarAgua();
    const plano = await criarPlanoDeFoco('Leitura');
    await data.focus.start(plano.id, em('11:40'), FUSO);
    const granola = await cadastrarGranola();
    await registrarRefeicao(HOJE, granola, 200_000);
    await premiarTreinos(3);
    await data.energy.enable(AGORA);
    render(<Tela data={data} />);

    // Tudo o que é novo aparece...
    await screen.findByRole('region', { name: /foco em andamento/i });
    await screen.findByText(/ingestão informada hoje/i);
    await screen.findByText(/nível 2\b/i);
    await screen.findByRole('region', { name: /para melhorar a estimativa/i });

    // ...mas a linha do tempo continua só com os 3 lembretes de água.
    const lista = screen.getByRole('list', { name: /linha do tempo/i });
    const itens = within(lista).getAllByRole('listitem');
    expect(itens).toHaveLength(3);
    for (const item of itens) {
      expect(item.textContent).toMatch(/água/i);
      expect(item.textContent).not.toMatch(/leitura|kcal|nível|medidas pessoais/i);
    }
    expect(within(lista).queryByRole('timer')).toBeNull();
  });

  it('o resumo de água continua aparecendo junto com as novidades', async () => {
    await configurarAgua();
    await premiarTreinos(1);
    render(<Tela data={data} />);

    await screen.findByText(/nível 1\b/i);
    expect(screen.getByText(/água registrada hoje/i)).toBeTruthy();
  });

  it('sem Foco, refeições, XP nem Balanço, Hoje fica como antes', async () => {
    await configurarAgua();
    render(<Tela data={data} onOpenFocus={vi.fn()} />);

    await screen.findByRole('list', { name: /linha do tempo/i });
    await esperarCarregar();
    expect(screen.queryByRole('region', { name: /foco em andamento/i })).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.queryByRole('button', { name: /abrir foco/i })).toBeNull();
    expect(screen.queryByText(/ingestão informada/i)).toBeNull();
    expect(screen.queryByText(/nível \d/i)).toBeNull();
    expect(screen.queryByRole('region', { name: /para melhorar a estimativa/i })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sem nada planejado e sem dados novos, mantém a mensagem de dia vazio', async () => {
    render(<Tela data={data} />);

    expect(await screen.findByText(/nada planejado para hoje/i)).toBeTruthy();
    expect(screen.queryByText(/ingestão informada/i)).toBeNull();
    expect(screen.queryByText(/nível \d/i)).toBeNull();
  });
});
