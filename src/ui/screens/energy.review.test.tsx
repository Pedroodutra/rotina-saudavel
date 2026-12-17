// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { ENERGY_MODEL_VERSION, type EnergyProfile } from '../../domain/energy';
import { calibratedRange, type CalibratedResult } from '../../domain/energy-calibration';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { IsoUtc, LocalDate } from '../../domain/types';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import { TrendChart, type TrendSeries } from '../components/trend-chart';
import { EnergyScreen } from './energy';

/**
 * T-113 volta 2 — correções da revisão: faixa calibrada com margem, treino sem
 * peso, estados de carga/erro, avisos de status, respostas atrasadas, erros por
 * campo, balanço parcial e ajustes do gráfico.
 */

const HOJE: LocalDate = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-balanco-revisao-${crypto.randomUUID()}`);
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

const PERFIL: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
  effectiveFrom: '2026-12-01',
  heightCm: 170,
  birthYear: 1990,
  sex: 'female',
  activityLevel: 'mostly_sitting',
  trainingIntensity: 'moderate',
};

async function ligarComPerfil(): Promise<void> {
  await data.energy.enable(AGORA);
  await data.energy.saveProfile(PERFIL, AGORA);
}

async function ligarComPerfilEPeso(): Promise<void> {
  await ligarComPerfil();
  await data.energy.addWeight(70_000, localToUtc(HOJE, '07:00', FUSO).utc, FUSO);
}

async function comer(dia: LocalDate, kcal: number): Promise<void> {
  const food = await data.nutrition.saveFood(
    {
      id: crypto.randomUUID(),
      name: `Comida ${crypto.randomUUID().slice(0, 6)}`,
      baseQuantityMilli: 1_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 1_000, proteinMg: 0, carbsMg: 0, fatMg: 0 },
    },
    AGORA,
  );
  const meal = await data.nutrition.createMeal(
    { mealType: 'lunch', occurredAtUtc: localToUtc(dia, '12:00', FUSO).utc, timeZoneId: FUSO },
    AGORA,
  );
  await data.nutrition.addItem(meal.id, food.id, kcal * 1_000);
}

/** 3 séries de supino 40 kg × 15, 4 s/rep (3 min de trabalho), 2 min de descanso real, volume 1.800 kg. */
async function treinoDeHoje(): Promise<void> {
  await db.exercises.add({
    id: 'ex-supino-rev',
    name: 'Supino',
    instructions: '',
    primaryGroup: 'peito',
    equipment: 'barra',
    trackingMode: 'weight_reps',
    secondsPerRep: 4,
    builtIn: false,
  });
  await db.trainingPlans.add({
    id: 'plano-rev',
    name: 'A',
    revision: 1,
    allowedWeekdays: [1, 3, 5],
    isActive: true,
    days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'ex-supino-rev', plannedSets: 3, restSeconds: 90 }] }],
  });
  const inicio = Date.parse(localToUtc(HOJE, '08:00', FUSO).utc);
  const em = (s: number): IsoUtc => new Date(inicio + s * 1000).toISOString();
  const id = crypto.randomUUID();
  const session: WorkoutSession = {
    id,
    planId: 'plano-rev',
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `occ-${id}`,
    status: 'completed',
    startedAtUtc: em(0),
    endedAtUtc: em(600),
  };
  await db.workoutSessions.add(session);
  const sets: SetLog[] = [60, 180, 300].map((t, i) => ({
    id: crypto.randomUUID(),
    sessionId: id,
    exerciseId: 'ex-supino-rev',
    exerciseNameSnapshot: 'Supino',
    trackingModeSnapshot: 'weight_reps',
    setIndex: i,
    loadGrams: 40_000,
    reps: 15,
    rir: 4,
    isWarmup: false,
    loggedAtUtc: em(t),
  }));
  await db.setLogs.bulkAdd(sets);
}

function num(n: number): RegExp {
  const r = Math.round(n);
  const abs = Math.abs(r).toString();
  const comPonto = abs.replace(/\B(?=(\d{3})+(?!\d))/g, '\\.?');
  return new RegExp(`${r < 0 ? '[-−]\\s?' : '(?<![-−\\d.])'}${comPonto}(?![\\d])`);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function secao(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name: nome });
}

function linhasDoCorpo(tabela: HTMLElement): HTMLElement[] {
  const corpo = tabela.querySelector('tbody');
  if (!corpo) throw new Error('tabela sem <tbody>');
  return within(corpo as HTMLElement).getAllByRole('row');
}

function calibrado(over: Partial<CalibratedResult> = {}): CalibratedResult {
  const w = over.w ?? 0.5;
  const k = over.k ?? 0.9;
  return {
    modelVersion: ENERGY_MODEL_VERSION,
    status: 'calibrated',
    weightSlopeKgPerDay: -0.02,
    observedKcal: { point: 2000, min: 1900, max: 2100 }, // ±5%, mais estreito que a fórmula
    validDays: 20,
    weighIns: 6,
    needs: [],
    ...over,
    w,
    k,
    multiplier: w * k + (1 - w),
  };
}

// ---- 1 e 2: faixa calibrada ---------------------------------------------------------

describe('Calibração — faixa calibrada com margem própria', () => {
  it('mostra a faixa de calibratedRange, a margem em % e a conta em uma linha', async () => {
    await ligarComPerfilEPeso();
    const cal = calibrado();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(cal);
    const dia = await data.energy.day(HOJE);
    if (!dia.estimate.ok) throw new Error('pré-condição: estimativa calculável');
    const { min, max } = dia.estimate.expenditure;
    const esperado = calibratedRange({ min, max, point: (min + max) / 2 }, cal);

    render(<EnergyScreen data={data} />);
    const secaoCal = await secao(/calibração/i);
    await waitFor(() => expect(secaoCal.textContent).toMatch(/gasto calibrado/i));
    const texto = secaoCal.textContent ?? '';
    expect(texto).toMatch(num(esperado.min));
    expect(texto).toMatch(num(esperado.max));
    expect(texto).toMatch(new RegExp(`±\\s?${Math.round(esperado.relativeMargin * 100)}\\s?%`));
    expect(texto).toMatch(/w·k \+ 1 − w/);
    expect(texto).toMatch(/0,7 e 1,3/);
  });

  it('rotula fórmula (hoje) e observado (média de 28 dias) e usa "faixa aproximada", nunca "IC 95%"', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(calibrado());
    render(<EnergyScreen data={data} />);
    const secaoCal = await secao(/calibração/i);
    await waitFor(() => expect(secaoCal.textContent).toMatch(/gasto observado/i));
    const texto = secaoCal.textContent ?? '';
    expect(texto).toMatch(/fórmula \(hoje\)/i);
    expect(texto).toMatch(/observado \(média dos dias válidos dos últimos 28 dias\)/i);
    expect(texto).toMatch(/faixa aproximada/i);
    expect(document.body.textContent).not.toMatch(/\bIC\b|95\s?%|intervalo de confiança/i);
  });

  it('avisa de forma neutra quando k bateu no limite; não avisa quando não bateu', async () => {
    await ligarComPerfilEPeso();
    const spy = vi.spyOn(data.energy, 'calibration').mockResolvedValue(calibrado({ k: 1.3 }));
    render(<EnergyScreen data={data} />);
    const secaoCal = await secao(/calibração/i);
    await waitFor(() => expect(secaoCal.textContent).toMatch(/limite do ajuste/i));
    expect(secaoCal.textContent).not.toMatch(/!|erro|falhou|atenção/i);
    cleanup();

    spy.mockResolvedValue(calibrado({ k: 1.1 }));
    render(<EnergyScreen data={data} />);
    const outra = await secao(/calibração/i);
    await waitFor(() => expect(outra.textContent).toMatch(/gasto observado/i));
    expect(outra.textContent).not.toMatch(/limite do ajuste/i);
  });
});

// ---- 3: treinos do dia ------------------------------------------------------------------

describe('Treinos do dia — com e sem peso', () => {
  it('dia com treino e sem nenhum peso: mostra trabalho, descanso, volume e o aviso de kcal', async () => {
    await ligarComPerfil();
    await treinoDeHoje();
    const dia = await data.energy.day(HOJE);
    expect(dia.trainings).toHaveLength(0);
    expect(dia.trainingsWithoutKcal).toHaveLength(1);

    render(<EnergyScreen data={data} />);
    const treinos = await secao(/treinos do dia/i);
    await waitFor(() => expect(treinos.textContent).toMatch(/tempo de trabalho/i));
    const texto = treinos.textContent ?? '';
    expect(texto).toMatch(/tempo de descanso/i);
    expect(texto).toMatch(/3\s?min/);
    expect(texto).toMatch(/2\s?min/);
    expect(texto).toMatch(/1\.?800\s?kg/);
    expect(texto).toMatch(/kcal: aparece depois do primeiro peso registrado/i);
    expect(texto).not.toMatch(/nenhum treino/i);
  });

  it('sem treino e sem peso: "Nenhum treino concluído hoje"', async () => {
    await ligarComPerfil();
    render(<EnergyScreen data={data} />);
    const treinos = await secao(/treinos do dia/i);
    await waitFor(() => expect(treinos.textContent).toMatch(/nenhum treino concluído hoje/i));
  });
});

// ---- 4: carga, avisos, corrida, erros por campo, balanço parcial -----------------------

describe('Carga e erros da tela', () => {
  it('mostra "Carregando…" enquanto ainda não se sabe se o módulo está ligado', async () => {
    vi.spyOn(data.energy, 'isEnabled').mockReturnValue(new Promise<boolean>(() => undefined));
    render(<EnergyScreen data={data} />);
    expect(await screen.findByText(/carregando…/i)).toBeTruthy();
  });

  it('erro de carga: role="alert" com texto amigável, sem a mensagem crua', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'day').mockRejectedValue(new Error('DexieError: falha interna xyz'));
    render(<EnergyScreen data={data} />);
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/não foi possível carregar/i);
    expect(alerta.textContent).not.toMatch(/dexie|xyz/i);
  });

  it('ignora a resposta atrasada de 30 dias quando a última escolha foi 7', async () => {
    await ligarComPerfilEPeso();
    const original = data.energy.history.bind(data.energy);
    let liberar30: () => void = () => undefined;
    const trava30 = new Promise<void>((r) => {
      liberar30 = r;
    });
    vi.spyOn(data.energy, 'history').mockImplementation(async (today, days) => {
      const result = await original(today, days);
      if (days === 30) await trava30;
      return result;
    });

    render(<EnergyScreen data={data} />);
    const hist = await secao(/^histórico$/i);
    await waitFor(() => expect(linhasDoCorpo(within(hist).getByRole('table'))).toHaveLength(7));
    fireEvent.click(within(hist).getByRole('button', { name: /^30 dias$/i }));
    fireEvent.click(within(hist).getByRole('button', { name: /^7 dias$/i }));
    await new Promise((r) => setTimeout(r, 50));
    liberar30();
    await new Promise((r) => setTimeout(r, 50));
    expect(linhasDoCorpo(within(hist).getByRole('table'))).toHaveLength(7);
    expect(within(hist).getByRole('button', { name: /^7 dias$/i }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Medidas — avisos de status e erros por campo', () => {
  it('"Peso registrado." depois de registrar; "Medidas salvas." some na próxima ação', async () => {
    await ligarComPerfil();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    preencher(within(medidas).getByLabelText(/peso \(kg\)/i), '70');
    fireEvent.click(within(medidas).getByRole('button', { name: /registrar peso/i }));
    await waitFor(() => expect(within(medidas).getByRole('status').textContent).toMatch(/peso registrado/i));

    fireEvent.click(within(medidas).getByRole('button', { name: /salvar medidas/i }));
    await waitFor(() => expect(within(medidas).getByRole('status').textContent).toMatch(/medidas salvas/i));

    const registrar = within(medidas).getByRole('button', { name: /registrar peso/i }) as HTMLButtonElement;
    await waitFor(() => expect(registrar.disabled).toBe(false));
    preencher(within(medidas).getByLabelText(/peso \(kg\)/i), '0');
    fireEvent.click(registrar);
    await screen.findByRole('alert');
    expect(within(medidas).getByRole('status').textContent).not.toMatch(/medidas salvas/i);
  });

  it('altura e ano inválidos marcam os próprios campos (aria-invalid + aria-describedby)', async () => {
    await data.energy.enable(AGORA);
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);
    const altura = within(medidas).getByLabelText(/altura \(cm\)/i);
    const ano = within(medidas).getByLabelText(/ano de nascimento/i);

    preencher(altura, 'abc');
    preencher(ano, '12');
    fireEvent.click(within(medidas).getByRole('button', { name: /salvar medidas/i }));

    await waitFor(() => expect(altura.getAttribute('aria-invalid')).toBe('true'));
    expect(ano.getAttribute('aria-invalid')).toBe('true');
    const erroAltura = document.getElementById(altura.getAttribute('aria-describedby') ?? '');
    const erroAno = document.getElementById(ano.getAttribute('aria-describedby') ?? '');
    expect(erroAltura?.textContent).toMatch(/altura/i);
    expect(erroAno?.textContent).toMatch(/ano de nascimento/i);
  });

  it('data de pesagem no futuro marca o campo de data, não o de peso', async () => {
    await data.energy.enable(AGORA);
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);
    const peso = within(medidas).getByLabelText(/peso \(kg\)/i);
    const dataCampo = within(medidas).getByLabelText(/data da pesagem/i);

    preencher(peso, '70');
    preencher(dataCampo, '2026-12-20');
    fireEvent.click(within(medidas).getByRole('button', { name: /registrar peso/i }));

    await waitFor(() => expect(dataCampo.getAttribute('aria-invalid')).toBe('true'));
    expect(peso.getAttribute('aria-invalid')).toBeNull();
    expect(document.getElementById(dataCampo.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/data/i);
  });
});

describe('Balanço do dia — parcial', () => {
  it('com refeições e sem "dia completo", a faixa do balanço é rotulada como parcial', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1500);
    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(/parcial/i));
    expect(balanco.textContent).toMatch(/não marcado como completo/i);
  });

  it('com o dia completo, não aparece "parcial"', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1500);
    await data.nutrition.markDayComplete(HOJE, true, AGORA);
    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(/balanço \(estimativa\)/i));
    expect(balanco.textContent).not.toMatch(/parcial/i);
  });
});

// ---- 5: gráfico -----------------------------------------------------------------------------

const ROTULOS = ['10/12', '11/12', '12/12', '13/12', '14/12', '15/12', '16/12'];

function pesoSerie(valores: (number | undefined)[]): TrendSeries {
  return {
    id: 'weight',
    name: 'Peso',
    unit: 'kg',
    points: ROTULOS.map((label, i) => {
      const value = valores[i];
      return value === undefined ? { label } : { label, value };
    }),
  };
}

/** Números (pt-BR) dos rótulos do eixo Y no SVG. */
function rotulosDoEixo(svg: Element): number[] {
  return Array.from(svg.querySelectorAll('text'))
    .map((t) => t.textContent ?? '')
    .filter((t) => /^\d+(,\d+)?$/.test(t) && !ROTULOS.includes(t))
    .map((t) => Number(t.replace(',', '.')));
}

describe('TrendChart — revisão', () => {
  it('eixo de peso com amplitude mínima de 2 kg (variação de 0,3 kg não ocupa o eixo todo)', () => {
    render(<TrendChart title="Histórico de 7 dias" series={[pesoSerie([70, 70.1, 70.2, 70.3, 70.2, 70.1, 70])]} />);
    const valores = rotulosDoEixo(screen.getByRole('img'));
    expect(valores.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...valores) - Math.min(...valores)).toBeGreaterThanOrEqual(1.9);
  });

  it('"Sem dados no período." quando todas as séries estão vazias', () => {
    render(<TrendChart title="Histórico de 7 dias" series={[pesoSerie([])]} />);
    expect(screen.getByText(/sem dados no período/i)).toBeTruthy();
  });

  it('com algum dado, não mostra "Sem dados no período."', () => {
    render(<TrendChart title="Histórico de 7 dias" series={[pesoSerie([undefined, 70])]} />);
    expect(screen.queryByText(/sem dados no período/i)).toBeNull();
  });

  it('a área rolável da tabela recebe foco por teclado e tem nome', () => {
    render(<TrendChart title="Histórico de 7 dias" series={[pesoSerie([70])]} />);
    const tabela = screen.getByRole('table');
    const area = tabela.parentElement as HTMLElement;
    expect(area.getAttribute('tabindex')).toBe('0');
    expect(area.getAttribute('aria-label')).toMatch(/histórico de 7 dias/i);
  });
});
