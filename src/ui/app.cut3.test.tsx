// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../data';
import { RotinaDB } from '../data/db';
import { DEFAULT_MEAL_REMINDERS_MINUTES } from '../domain/meal-schedule';
import { deviceTimeZone, localToUtc } from '../domain/time';
import type { ExerciseDefinition, PlanExercise, TrainingPlan, WorkoutSession } from '../domain/training/types';
import { App } from './app';

/**
 * T-329: a casca (`app.tsx`) do corte 3. Contrato assumido:
 *
 * H17 (D3-5):
 * - Passar o portão 18+ PELA TELA grava `profile.setupStatus = 'pending'` (instalação nova).
 *   Com `pending`, o `SetupFlow` aparece dentro da casca, no lugar do conteúdo de Hoje, com a
 *   barra de abas visível e Hoje selecionada (`app.test.tsx` exige a barra logo após o portão).
 *   Outras abas continuam abrindo; voltar a Hoje mostra o cadastro de novo enquanto `pending`.
 * - `onDone('enabled')` ⇒ `setupStatus = 'done'`; `onDone('skipped')` ⇒ `'skipped'`. Em ambos,
 *   Hoje volta. Reabrir depois não mostra o cadastro de novo e não duplica o consentimento,
 *   mesmo se a gravação separada do `setupStatus` pela camada de perfil falhar (sugestão da
 *   Sentinela: gravar o status na mesma transação do `enableWithMeasures`, ou tratar
 *   "pending com o Balanço ligado" como concluído).
 * - Quem já usava o app (perfil sem `setupStatus`) abre direto em Hoje e vê o cartão
 *   (`needsMeasuresCard`): região com título h2 "Complete suas medidas para ligar o Balanço",
 *   um botão /completar/i que abre o MESMO fluxo (no lugar de Hoje, com abas) e um botão
 *   /dispensar/i que grava `measuresCardDismissedAt` e tira o cartão para sempre.
 *   Sem cartão com o Balanço ligado ou com `setupStatus` 'done'/'skipped'.
 * - Uma nova confirmação 18+ (texto atualizado) não apaga um `setupStatus` já 'done'.
 *
 * H18: Hoje sem plano de treino mostra um atalho (botão com "assistente" no nome) que leva à
 * aba Treino, onde o assistente aparece.
 *
 * H23: Hoje mostra o `DaySummaryPanel` (título h2 "Hoje"); tocar num item leva a
 * água → Saúde/Água, refeições → Saúde/Alimentação, remédios → Saúde/Remédios, treino → Treino.
 * Continua um único h1 no main.
 *
 * H21: `startDayNotificationSync(data)` roda ao abrir e a função devolvida é chamada ao
 * desmontar. `?abrir=agua` abre Saúde → Água (sem pular o portão 18+). A mensagem do SW
 * `{ type: 'rotina:open', target: 'agua' }` (via `listenToServiceWorker(…, onOpen)`) abre
 * Saúde → Água.
 *
 * H24: a casca passa `postWorkout` ao `TrainingScreen`: concluir um treino mostra "Fim do treino".
 *
 * H19: `ensureFullCatalog` roda ao abrir (120 exercícios, sem duplicar nem mexer nos próprios).
 *
 * Fakes: `navigator.serviceWorker` (EventTarget + `ready`); `startDayNotificationSync` é o
 * real, embrulhado num espião.
 */

const espiao = vi.hoisted(() => ({
  starts: [] as unknown[][],
  stops: [] as Array<{ calls: number }>,
}));

vi.mock('../pwa/notification-sync', async (importOriginal) => {
  const real = await importOriginal<typeof import('../pwa/notification-sync')>();
  return {
    ...real,
    startDayNotificationSync: (...args: Parameters<typeof real.startDayNotificationSync>) => {
      espiao.starts.push(args);
      const stopReal = real.startDayNotificationSync(...args);
      const registro = { calls: 0 };
      espiao.stops.push(registro);
      return () => {
        registro.calls += 1;
        stopReal();
      };
    },
  };
});

// Quarta-feira, 16/12/2026, 15:00 no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '15:00', FUSO).utc;
const ESPERA = { timeout: 3000 };

const SUPINO = { id: 'cat-supino-reto-halteres', nome: 'Supino reto com halteres' };

let db: RotinaDB;
let data: DataLayer;
let swFalso: EventTarget & { ready: Promise<unknown> };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-app-c3-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  espiao.starts.length = 0;
  espiao.stops.length = 0;
  swFalso = Object.assign(new EventTarget(), {
    ready: Promise.resolve({
      showNotification: vi.fn(() => Promise.resolve()),
      getNotifications: vi.fn(() => Promise.resolve([])),
    }),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: swFalso, configurable: true, writable: true });
  window.history.replaceState(null, '', '/');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  window.history.replaceState(null, '', '/');
  await db.delete();
  await data.eventQueue.delete();
});

// ---- ajudantes ----------------------------------------------------------------

async function usuarioAntigo(): Promise<void> {
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
}

async function barraDeAbas(): Promise<HTMLElement> {
  return screen.findByRole('navigation', { name: /seções/i }, ESPERA);
}

async function abaAtual(rotulo: string): Promise<void> {
  const nav = await barraDeAbas();
  await waitFor(() => {
    expect(within(nav).getByRole('button', { name: rotulo }).getAttribute('aria-current')).toBe('page');
  }, ESPERA);
}

async function abrirAba(rotulo: string): Promise<void> {
  const nav = await barraDeAbas();
  fireEvent.click(within(nav).getByRole('button', { name: rotulo }));
  await abaAtual(rotulo);
}

async function passarPortao(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i }, ESPERA));
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escolher(rotulo: RegExp, opcao: RegExp): void {
  const radio = screen.queryByRole('radio', { name: opcao });
  if (radio) {
    fireEvent.click(radio);
    fireEvent.change(radio);
    return;
  }
  const select = screen.getByLabelText(rotulo) as HTMLSelectElement;
  const option = Array.from(select.options).find((o) => opcao.test(o.textContent ?? ''));
  if (!option) throw new Error(`opção ${String(opcao)} não encontrada`);
  preencher(select, option.value);
}

async function passo(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 2, name: nome }, ESPERA);
}

function continuar(): void {
  fireEvent.click(screen.getByRole('button', { name: /^continuar$/i }));
}

/** Primeiro passo do cadastro (altura). */
function cadastroNaTela(): Promise<HTMLElement> {
  return passo(/sua altura/i);
}

async function cincoMedidas(): Promise<void> {
  await cadastroNaTela();
  preencher(screen.getByLabelText(/altura \(cm\)/i), '170');
  continuar();
  await passo(/ano de nascimento/i);
  preencher(screen.getByLabelText(/ano de nascimento/i), '1990');
  continuar();
  await passo(/peso/i);
  preencher(screen.getByLabelText(/peso \(kg\)/i), '72,5');
  continuar();
  await passo(/sexo/i);
  escolher(/sexo usado na fórmula/i, /feminino/i);
  continuar();
  await passo(/atividade/i);
  escolher(/nível de atividade/i, /sentada/i);
  continuar();
}

function ligarOBalanco(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^ligar o balanço$/i }, ESPERA);
}

async function hojeCarregado(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: /^hoje$/i }, ESPERA);
  await screen.findByText(/água registrada hoje/i, undefined, ESPERA);
  // O cartão, o painel e o cadastro carregam do IndexedDB em paralelo.
  await new Promise((r) => setTimeout(r, 150));
}

function semCadastro(): void {
  expect(screen.queryByRole('heading', { level: 2, name: /sua altura/i })).toBeNull();
  expect(screen.queryByRole('button', { name: /^ligar o balanço$/i })).toBeNull();
}

const CARTAO = /complete suas medidas para ligar o balanço/i;

function cartao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: CARTAO }, ESPERA);
}

function semCartao(): void {
  expect(screen.queryByRole('region', { name: CARTAO })).toBeNull();
  expect(screen.queryByText(CARTAO)).toBeNull();
}

async function setupStatus(): Promise<string | undefined> {
  return (await db.profile.get('singleton'))?.setupStatus;
}

async function reabrir(): Promise<void> {
  cleanup();
  render(<App data={data} />);
  await barraDeAbas();
}

async function grupoSaude(): Promise<HTMLElement> {
  return screen.findByRole('group', { name: 'Saúde' }, ESPERA);
}

async function emSaude(segmento: 'Água' | 'Alimentação' | 'Remédios'): Promise<void> {
  await abaAtual('Saúde');
  const g = await grupoSaude();
  await waitFor(() => {
    expect(within(g).getByRole('button', { name: segmento }).getAttribute('aria-pressed')).toBe('true');
  }, ESPERA);
  expect(await screen.findByRole('heading', { level: 1, name: segmento }, ESPERA)).toBeTruthy();
}

async function painelHoje(): Promise<HTMLElement> {
  const titulo = await screen.findByRole('heading', { level: 2, name: /^hoje$/i }, ESPERA);
  const secao = titulo.closest('section');
  if (!secao) throw new Error('o título "Hoje" do painel não está numa seção');
  return secao;
}

async function itemDoPainel(nome: RegExp): Promise<HTMLElement> {
  return within(await painelHoje()).findByRole('button', { name: nome }, ESPERA);
}

function px(exerciseId: string): PlanExercise {
  return { exerciseId, plannedSets: 1, repMin: 10, repMax: 10, restSeconds: 90 };
}

const PLANO_AB: TrainingPlan = {
  id: 'plano-ab',
  name: 'AB',
  revision: 1,
  days: [
    { id: 'dia-a', label: 'A', exercises: [px(SUPINO.id)] },
    { id: 'dia-b', label: 'B', exercises: [px(SUPINO.id)] },
  ],
  allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  isActive: true,
};

async function planoDeTreino(): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(PLANO_AB);
}

// ---------------------------------------------------------------------------
// H17: primeiro uso
// ---------------------------------------------------------------------------

describe('T-329 H17: cadastro inicial no primeiro uso', () => {
  it('depois do portão 18+, o cadastro aparece no lugar de Hoje, com a barra de abas e Hoje selecionada', async () => {
    render(<App data={data} />);
    await passarPortao();

    expect(await cadastroNaTela()).toBeTruthy();
    await abaAtual('Hoje');
    expect(within(screen.getByRole('main')).queryByText(/nada planejado para hoje/i)).toBeNull();
    expect(within(screen.getByRole('main')).queryByText(/água registrada hoje/i)).toBeNull();
  });

  it('passar o portão pela tela grava setupStatus "pending"', async () => {
    render(<App data={data} />);
    await passarPortao();

    await cadastroNaTela();
    await waitFor(async () => expect(await setupStatus()).toBe('pending'), ESPERA);
  });

  it('o cadastro fica dentro do main e não acrescenta h1', async () => {
    render(<App data={data} />);
    await passarPortao();

    const titulo = await cadastroNaTela();
    expect(screen.getByRole('main').contains(titulo)).toBe(true);
    expect(within(screen.getByRole('main')).queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });

  it('com o cadastro pendente, as outras abas abrem, e voltar a Hoje mostra o cadastro de novo', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cadastroNaTela();

    await abrirAba('Treino');
    expect(screen.queryByRole('heading', { level: 2, name: /sua altura/i })).toBeNull();
    await abrirAba('Hoje');
    expect(await cadastroNaTela()).toBeTruthy();
  });

  it('fechar no meio e reabrir (status "pending") mostra o cadastro de novo', async () => {
    await usuarioAntigo();
    await db.profile.update('singleton', { setupStatus: 'pending' });
    render(<App data={data} />);

    expect(await cadastroNaTela()).toBeTruthy();
    await abaAtual('Hoje');
  });

  it('aceite H17: 5 medidas e "Ligar o Balanço" ⇒ Perfil → Balanço mostra a estimativa do dia sem pedir mais nada', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    fireEvent.click(await ligarOBalanco());

    await screen.findByRole('heading', { level: 1, name: /^hoje$/i }, ESPERA);
    await abrirAba('Perfil');
    const perfil = await screen.findByRole('group', { name: 'Perfil' }, ESPERA);
    fireEvent.click(await within(perfil).findByRole('button', { name: 'Balanço' }, ESPERA));
    await screen.findByRole('heading', { level: 1, name: 'Balanço' }, ESPERA);
    const estimativa = await screen.findByText(/estimativa da fórmula \(hoje\)/i, undefined, ESPERA);
    const valor = estimativa.parentElement?.querySelector('dd')?.textContent ?? '';
    expect(valor).toMatch(/\d.*kcal/);
    expect(screen.queryByRole('heading', { name: /o que falta para calcular/i })).toBeNull();
  });

  it('"Ligar o Balanço" grava setupStatus "done" e volta para Hoje', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    fireEvent.click(await ligarOBalanco());

    await waitFor(async () => expect(await setupStatus()).toBe('done'), ESPERA);
    await hojeCarregado();
    semCadastro();
    await abaAtual('Hoje');
  });

  it('reabrir depois de concluir não mostra o cadastro de novo e há um único consentimento', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    fireEvent.click(await ligarOBalanco());
    await waitFor(async () => expect(await setupStatus()).toBe('done'), ESPERA);

    await reabrir();
    await hojeCarregado();
    semCadastro();
    semCartao();
    expect(await db.consentRecords.count()).toBe(1);
  });

  it('se a gravação separada do status falhar depois de ligar, reabrir não pede o consentimento de novo', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    await ligarOBalanco();
    await waitFor(async () => expect(await setupStatus()).toBe('pending'), ESPERA);
    // Daqui em diante a camada de perfil recusa gravar: o status tem de ir junto com o consentimento.
    vi.spyOn(data.profile, 'update').mockRejectedValue(new Error('falha simulada'));
    fireEvent.click(await ligarOBalanco());
    await waitFor(async () => expect(await data.energy.isEnabled()).toBe(true), ESPERA);
    await new Promise((r) => setTimeout(r, 150));
    vi.restoreAllMocks();

    await reabrir();
    await hojeCarregado();
    semCadastro();
    expect(await db.consentRecords.count()).toBe(1);
  });

  it('falha em "Ligar o Balanço" ⇒ continua no cadastro, com o aviso, e o status segue "pending"', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    await ligarOBalanco();
    vi.spyOn(data.energy, 'enableWithMeasures').mockRejectedValue(new Error('falha simulada'));
    fireEvent.click(await ligarOBalanco());

    expect(await screen.findByRole('alert', undefined, ESPERA)).toBeTruthy();
    expect(await ligarOBalanco()).toBeTruthy();
    expect(await setupStatus()).toBe('pending');
    expect(await db.consentRecords.count()).toBe(0);
  });

  it('"Agora não" ⇒ setupStatus "skipped", Hoje aparece e nenhuma medida é gravada', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    await ligarOBalanco();
    fireEvent.click(screen.getByRole('button', { name: /agora não/i }));

    await waitFor(async () => expect(await setupStatus()).toBe('skipped'), ESPERA);
    await hojeCarregado();
    semCadastro();
    expect(await db.consentRecords.count()).toBe(0);
    expect(await db.energyProfiles.count()).toBe(0);
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('reabrir depois de "Agora não" não mostra o cadastro nem o cartão de medidas', async () => {
    render(<App data={data} />);
    await passarPortao();
    await cincoMedidas();
    await ligarOBalanco();
    fireEvent.click(screen.getByRole('button', { name: /agora não/i }));
    await waitFor(async () => expect(await setupStatus()).toBe('skipped'), ESPERA);

    await reabrir();
    await hojeCarregado();
    semCadastro();
    semCartao();
  });

  it('nova confirmação 18+ (texto atualizado) não apaga um cadastro já concluído', async () => {
    await usuarioAntigo();
    await db.profile.update('singleton', { adultNoticeVersion: '2000-01-01', setupStatus: 'done' });
    render(<App data={data} />);
    await passarPortao();

    await hojeCarregado();
    semCadastro();
    expect(await setupStatus()).toBe('done');
  });
});

// ---------------------------------------------------------------------------
// H17: quem já usava o app
// ---------------------------------------------------------------------------

describe('T-329 H17: quem já usava o app vê o cartão de medidas', () => {
  beforeEach(async () => {
    await usuarioAntigo();
  });

  it('abre direto em Hoje, sem o cadastro inteiro', async () => {
    render(<App data={data} />);

    await hojeCarregado();
    semCadastro();
  });

  it('Hoje mostra o cartão "Complete suas medidas para ligar o Balanço" com título h2', async () => {
    render(<App data={data} />);

    const c = await cartao();
    expect(within(c).getByRole('heading', { level: 2, name: CARTAO })).toBeTruthy();
  });

  it('o cartão abre o mesmo cadastro, no lugar de Hoje e com as abas', async () => {
    render(<App data={data} />);

    fireEvent.click(within(await cartao()).getByRole('button', { name: /completar/i }));

    expect(await cadastroNaTela()).toBeTruthy();
    await abaAtual('Hoje');
    semCartao();
  });

  it('completar pelo cartão liga o Balanço, grava "done" e o cartão não volta', async () => {
    render(<App data={data} />);
    fireEvent.click(within(await cartao()).getByRole('button', { name: /completar/i }));
    await cincoMedidas();
    fireEvent.click(await ligarOBalanco());

    await waitFor(async () => expect(await data.energy.isEnabled()).toBe(true), ESPERA);
    await waitFor(async () => expect(await setupStatus()).toBe('done'), ESPERA);
    await hojeCarregado();
    semCartao();
    semCadastro();

    await reabrir();
    await hojeCarregado();
    semCartao();
    semCadastro();
  });

  it('"Dispensar" tira o cartão e grava a dispensa', async () => {
    render(<App data={data} />);

    fireEvent.click(within(await cartao()).getByRole('button', { name: /dispensar/i }));

    await waitFor(() => semCartao(), ESPERA);
    await waitFor(async () => expect((await db.profile.get('singleton'))?.measuresCardDismissedAt).toBe(AGORA), ESPERA);
  });

  it('dispensado, o cartão não volta ao reabrir, e o cadastro não aparece', async () => {
    render(<App data={data} />);
    fireEvent.click(within(await cartao()).getByRole('button', { name: /dispensar/i }));
    await waitFor(async () => expect((await db.profile.get('singleton'))?.measuresCardDismissedAt).toBeDefined(), ESPERA);

    await reabrir();
    await hojeCarregado();
    semCartao();
    semCadastro();
  });

  it('com o Balanço já ligado não há cartão', async () => {
    await data.cipher.init();
    await data.energy.enable('2026-12-02T12:00:00.000Z');
    render(<App data={data} />);

    await hojeCarregado();
    semCartao();
  });

  it.each(['done', 'skipped'] as const)('com setupStatus "%s" não há cartão', async (status) => {
    await db.profile.update('singleton', { setupStatus: status });
    render(<App data={data} />);

    await hojeCarregado();
    semCartao();
    semCadastro();
  });

  it('Hoje com o cartão e o painel continua com um único h1 no main', async () => {
    render(<App data={data} />);
    await cartao();
    await painelHoje();

    const h1 = within(screen.getByRole('main')).getAllByRole('heading', { level: 1 });
    expect(h1.map((h) => h.textContent?.trim())).toEqual(['Hoje']);
  });
});

// ---------------------------------------------------------------------------
// H18: atalho do assistente
// ---------------------------------------------------------------------------

describe('T-329 H18: atalho para o assistente em Hoje', () => {
  beforeEach(async () => {
    await usuarioAntigo();
  });

  it('sem plano de treino, Hoje mostra o atalho e ele leva à aba Treino, com o assistente', async () => {
    render(<App data={data} />);

    const atalho = await within(screen.getByRole('main')).findByRole('button', { name: /assistente/i }, ESPERA);
    fireEvent.click(atalho);

    await abaAtual('Treino');
    expect(await screen.findByRole('region', { name: /assistente de treino/i }, ESPERA)).toBeTruthy();
  });

  it('com plano de treino, Hoje não mostra o atalho', async () => {
    await planoDeTreino();
    render(<App data={data} />);

    await screen.findByRole('button', { name: /abrir treino/i }, ESPERA);
    await hojeCarregado();
    expect(within(screen.getByRole('main')).queryByRole('button', { name: /assistente/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// H23: painel do dia
// ---------------------------------------------------------------------------

describe('T-329 H23: painel "Hoje" na aba Hoje', () => {
  beforeEach(async () => {
    await usuarioAntigo();
    await db.profile.update('singleton', { timeZoneId: FUSO });
    await data.cipher.init();
    await data.water.saveConfig(
      { start: '08:00', end: '22:00', intervalMinutes: 120 },
      { suggestedAmountMl: 250, quickAmountsMl: [250, 500], dailyGoalMl: 2000 },
      FUSO,
      '2026-12-01',
    );
  });

  it('Hoje mostra o painel, com título h2 "Hoje", dentro do main', async () => {
    render(<App data={data} />);

    const painel = await painelHoje();
    expect(screen.getByRole('main').contains(painel)).toBe(true);
    expect(await itemDoPainel(/^água \d/i)).toBeTruthy();
  });

  it('água leva a Saúde → Água, mesmo se o último segmento de Saúde era Remédios', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');
    fireEvent.click(within(await grupoSaude()).getByRole('button', { name: 'Remédios' }));
    await emSaude('Remédios');
    await abrirAba('Hoje');

    fireEvent.click(await itemDoPainel(/^água \d/i));

    await emSaude('Água');
  });

  it('refeições levam a Saúde → Alimentação', async () => {
    await data.mealSchedule.save(
      {
        mealType: 'dinner',
        label: 'Jantar',
        plannedItems: [],
        remindersMinutesBefore: [...DEFAULT_MEAL_REMINDERS_MINUTES],
        rule: { type: 'daily', times: ['20:00'] },
      },
      '2026-12-01T12:00:00.000Z',
    );
    render(<App data={data} />);

    fireEvent.click(await itemDoPainel(/^refeições \d+ de \d+$/i));

    await emSaude('Alimentação');
  });

  it('remédios levam a Saúde → Remédios', async () => {
    await data.medication.create({ name: 'Remédio A', instructions: '' }, { type: 'daily', times: ['20:00'] }, '2026-12-01');
    render(<App data={data} />);

    fireEvent.click(await itemDoPainel(/^remédios \d+ de \d+$/i));

    await emSaude('Remédios');
  });

  it('treino leva à aba Treino', async () => {
    await planoDeTreino();
    render(<App data={data} />);

    fireEvent.click(await itemDoPainel(/^treino a pendente$/i));

    await abaAtual('Treino');
    expect(await screen.findByRole('region', { name: /próxima sessão/i }, ESPERA)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// H21: notificação do dia e abertura em Água
// ---------------------------------------------------------------------------

describe('T-329 H21: sincronização da notificação do dia', () => {
  beforeEach(async () => {
    await usuarioAntigo();
  });

  it('startDayNotificationSync(data) roda uma vez ao abrir', async () => {
    render(<App data={data} />);
    await barraDeAbas();

    await waitFor(() => expect(espiao.starts).toHaveLength(1), ESPERA);
    expect(espiao.starts[0]?.[0]).toBe(data);
  });

  it('desmontar a casca chama a função que para a sincronização', async () => {
    const { unmount } = render(<App data={data} />);
    await barraDeAbas();
    await waitFor(() => expect(espiao.stops).toHaveLength(1), ESPERA);
    expect(espiao.stops[0]?.calls).toBe(0);

    unmount();

    expect(espiao.stops.every((s) => s.calls === 1)).toBe(true);
  });

  it('ao abrir, a fila de eventos do SW é consolidada', async () => {
    const consolidar = vi.spyOn(data.events, 'consolidate');
    render(<App data={data} />);
    await barraDeAbas();

    await waitFor(() => expect(consolidar).toHaveBeenCalled(), ESPERA);
  });
});

describe('T-329 H21: abrir em Saúde → Água', () => {
  it('"?abrir=agua" na URL abre Saúde → Água', async () => {
    await usuarioAntigo();
    window.history.replaceState(null, '', '/?abrir=agua');
    render(<App data={data} />);

    await emSaude('Água');
  });

  it('"?abrir=agua" não pula o portão 18+', async () => {
    window.history.replaceState(null, '', '/?abrir=agua');
    render(<App data={data} />);

    expect(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i }, ESPERA)).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('um valor desconhecido em "?abrir" fica em Hoje', async () => {
    await usuarioAntigo();
    window.history.replaceState(null, '', '/?abrir=outra-coisa');
    render(<App data={data} />);

    await hojeCarregado();
    await abaAtual('Hoje');
  });

  it('a mensagem "rotina:open" do SW abre Saúde → Água, mesmo vindo de Alimentação', async () => {
    await usuarioAntigo();
    render(<App data={data} />);
    await abrirAba('Saúde');
    fireEvent.click(within(await grupoSaude()).getByRole('button', { name: 'Alimentação' }));
    await emSaude('Alimentação');
    await abrirAba('Foco');
    // Dá tempo para a casca começar a ouvir o SW (efeitos depois do carregamento).
    await new Promise((r) => setTimeout(r, 150));

    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:open', target: 'agua' } }));

    await emSaude('Água');
  });

  it('mensagem do SW com destino desconhecido não muda de aba', async () => {
    await usuarioAntigo();
    render(<App data={data} />);
    await abrirAba('Foco');
    // Dá tempo para a casca começar a ouvir o SW (efeitos depois do carregamento).
    await new Promise((r) => setTimeout(r, 150));

    swFalso.dispatchEvent(new MessageEvent('message', { data: { type: 'rotina:open', target: 'perfil' } }));
    await new Promise((r) => setTimeout(r, 100));

    await abaAtual('Foco');
  });
});

// ---------------------------------------------------------------------------
// H24: fim do treino no app real
// ---------------------------------------------------------------------------

async function sessaoAtual(): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.where('status').equals('in_progress').first();
}

async function semGravacaoEmAndamento(): Promise<void> {
  await waitFor(() => {
    for (const b of screen.queryAllByRole('button', { name: /registrar série|concluir treino/i })) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
    }
  }, ESPERA);
}

describe('T-329 H24: a casca passa postWorkout ao Treino', () => {
  it('concluir um treino pela aba Treino mostra "Fim do treino"', async () => {
    await usuarioAntigo();
    await data.cipher.init();
    await planoDeTreino();
    render(<App data={data} />);
    await abrirAba('Treino');

    const regiao = await screen.findByRole('region', { name: /próxima sessão/i }, ESPERA);
    fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }, ESPERA));
    await waitFor(async () => expect(await sessaoAtual()).toBeDefined(), ESPERA);

    const g = await screen.findByRole('group', { name: SUPINO.nome }, ESPERA);
    preencher(within(g).getByRole('spinbutton', { name: /carga/i }), '20');
    preencher(within(g).getByRole('spinbutton', { name: /repetições/i }), '10');
    await semGravacaoEmAndamento();
    fireEvent.click(within(g).getByRole('button', { name: /registrar série/i }));
    await waitFor(async () => expect(await db.setLogs.count()).toBe(1), ESPERA);
    await semGravacaoEmAndamento();

    fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }, ESPERA));
    const dialogo = await screen.findByRole('dialog', undefined, ESPERA);
    fireEvent.click(within(dialogo).getByRole('button', { name: /confirmar/i }));
    await waitFor(async () => expect(await sessaoAtual()).toBeUndefined(), ESPERA);

    expect(await screen.findByRole('region', { name: /fim do treino/i }, ESPERA)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// H19: catálogo ampliado ao abrir
// ---------------------------------------------------------------------------

describe('T-329 H19: ensureFullCatalog ao abrir', () => {
  it('ao abrir o app, o catálogo fica com 120 exercícios', async () => {
    await usuarioAntigo();
    render(<App data={data} />);
    await barraDeAbas();

    await waitFor(async () => expect(await db.exercises.count()).toBe(120), ESPERA);
  });

  it('quem já tinha os 12 iniciais e um exercício próprio fica com 121, sem duplicar nem mexer no próprio', async () => {
    await usuarioAntigo();
    await data.training.ensureCatalog();
    const proprio: ExerciseDefinition = {
      id: 'meu-exercicio',
      name: 'Meu exercício',
      instructions: 'Do meu jeito.',
      primaryGroup: 'peito',
      equipment: 'nenhum',
      trackingMode: 'bodyweight_reps',
      builtIn: false,
    };
    await db.exercises.add(proprio);
    render(<App data={data} />);
    await barraDeAbas();

    await waitFor(async () => expect(await db.exercises.count()).toBe(121), ESPERA);
    expect(await db.exercises.get('meu-exercicio')).toEqual(proprio);
  });

  it('abrir duas vezes não duplica o catálogo', async () => {
    await usuarioAntigo();
    render(<App data={data} />);
    await barraDeAbas();
    await waitFor(async () => expect(await db.exercises.count()).toBe(120), ESPERA);

    await reabrir();
    await new Promise((r) => setTimeout(r, 150));
    expect(await db.exercises.count()).toBe(120);
  });
});
