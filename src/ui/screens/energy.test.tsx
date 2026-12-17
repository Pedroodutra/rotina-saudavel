// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { ENERGY_MODEL_VERSION, type EnergyProfile } from '../../domain/energy';
import {
  calibratedRange,
  type CalibratedResult,
  type DataNeed,
  type InsufficientCalibration,
} from '../../domain/energy-calibration';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { IsoUtc, LocalDate } from '../../domain/types';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import { EnergyScreen } from './energy';

/**
 * Contrato de UI da tela Balanço (T-113, H15 ampliada). Regiões (<section> com
 * nome acessível via título):
 * - "Medidas": "Peso (kg)", "Data da pesagem", botão "Registrar peso", lista
 *   "Histórico de peso"; "Altura (cm)", "Ano de nascimento", "Sexo usado na
 *   fórmula" (Feminino/Masculino), "Nível de atividade do dia a dia" (Sentada a
 *   maior parte do dia / Em pé ou andando / Trabalho físico), "Intensidade do
 *   treino" (Leve/Moderada/Vigorosa), botão "Salvar medidas". Erro = role alert.
 * - "O que falta para calcular" (só quando a estimativa não fecha).
 * - "Balanço do dia": faixa "de X a Y kcal" + "estimativa"; "ingestão incompleta".
 * - "Treinos do dia": Tempo de trabalho, Tempo de descanso, Volume, kcal.
 * - "Calibração": Estimativa da fórmula, Gasto observado, Gasto calibrado,
 *   Confiança (w), Dias válidos, Pesagens usadas; lista "Para melhorar a estimativa".
 * - "Histórico": botões "7 dias"/"30 dias" (aria-pressed) + TrendChart.
 * - "Como calculamos": fonte, premissas, margens, versão do modelo.
 * Desligado: explica o módulo e aponta Ajustes (o ligar é da T-114).
 */

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE: LocalDate = '2026-12-16';
const ANTEONTEM: LocalDate = '2026-12-14';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-balanco-${crypto.randomUUID()}`);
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

// ---- ajudantes ----------------------------------------------------------------

const PERFIL: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
  effectiveFrom: '2026-12-01',
  heightCm: 170,
  birthYear: 1990,
  sex: 'female',
  activityLevel: 'mostly_sitting',
  trainingIntensity: 'moderate',
};

async function ligar(): Promise<void> {
  await data.energy.enable(AGORA);
}

async function ligarComPerfilEPeso(): Promise<void> {
  await ligar();
  await data.energy.saveProfile(PERFIL, AGORA);
  await data.energy.addWeight(70_000, localToUtc(HOJE, '07:00', FUSO).utc, FUSO);
}

/** Refeição de `kcal` inteiras no dia (alimento de 1 kcal por grama). */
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

const SUPINO = 'ex-supino-ui';
const PLANO = 'plano-ui';

/**
 * Treino concluído hoje: 3 séries de supino, 40 kg × 15 reps, 4 s/rep (60 s de
 * trabalho cada = 3 min), registradas a cada 120 s (60 s de descanso real × 2 =
 * 2 min, abaixo do teto 2 × 90 s). Volume = 3 × 40 kg × 15 = 1.800 kg.
 */
async function treinoDeHoje(): Promise<void> {
  await db.exercises.add({
    id: SUPINO,
    name: 'Supino',
    instructions: '',
    primaryGroup: 'peito',
    equipment: 'barra',
    trackingMode: 'weight_reps',
    secondsPerRep: 4,
    builtIn: false,
  });
  await db.trainingPlans.add({
    id: PLANO,
    name: 'A',
    revision: 1,
    allowedWeekdays: [1, 3, 5],
    isActive: true,
    days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: SUPINO, plannedSets: 3, restSeconds: 90 }] }],
  });
  const inicio = Date.parse(localToUtc(HOJE, '08:00', FUSO).utc);
  const em = (s: number): IsoUtc => new Date(inicio + s * 1000).toISOString();
  const id = crypto.randomUUID();
  const session: WorkoutSession = {
    id,
    planId: PLANO,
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
    exerciseId: SUPINO,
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

/** Regex de um número arredondado em pt-BR (separador de milhar opcional, "-" ou "−"). */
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

function escolher(select: HTMLElement, texto: RegExp): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => texto.test(o.textContent ?? ''));
  if (!opcao) throw new Error(`opção ${String(texto)} não encontrada`);
  preencher(select, opcao.value);
}

async function secao(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name: nome });
}

async function esperarUmPouco(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

function linhasDoCorpo(tabela: HTMLElement): HTMLElement[] {
  const corpo = tabela.querySelector('tbody');
  if (!corpo) throw new Error('tabela sem <tbody>');
  return within(corpo as HTMLElement).getAllByRole('row');
}

const BASE_CALIBRACAO = { modelVersion: ENERGY_MODEL_VERSION } as const;

function insuficiente(needs: DataNeed[], validDays = 3, weighIns = 1): InsufficientCalibration {
  return { ...BASE_CALIBRACAO, status: 'insufficient_data', w: 0, k: 1, multiplier: 1, validDays, weighIns, needs };
}

const CALIBRADO: CalibratedResult = {
  ...BASE_CALIBRACAO,
  status: 'calibrated',
  w: 0.5,
  k: 0.9,
  weightSlopeKgPerDay: -0.02,
  observedKcal: { point: 2000, min: 1812, max: 2247 },
  multiplier: 0.95,
  validDays: 20,
  weighIns: 6,
  needs: [],
};

/** Termos proibidos pela H15 (texto visível da tela inteira). */
const PROIBIDOS: RegExp[] = [
  /(?<!\d)7[.\s]?700(?!\d)/,
  /déficit|deficit/i,
  /superávit|superavit/i,
  /recomend/i,
  /sugest/i,
  /meta cal[oó]rica|meta de kcal|piso cal[oó]rico/i,
  /\bbom\b|\bruim\b/i,
  /previsão de peso|peso previsto|você (vai|irá|deve) (perder|ganhar)/i,
];

function semProibidos(): void {
  const texto = document.body.textContent ?? '';
  for (const p of PROIBIDOS) expect(texto).not.toMatch(p);
  expect(document.body.innerHTML).not.toMatch(/class="[^"]*\b(good|bad|bom|ruim|success|danger|positive|negative)\b/i);
}

// ---- módulo desligado ----------------------------------------------------------

describe('EnergyScreen — módulo desligado', () => {
  it('explica o módulo e aponta Ajustes para ligar', async () => {
    render(<EnergyScreen data={data} />);
    expect(await screen.findByText(/o balanço está desligado/i)).toBeTruthy();
    expect(screen.getByText(/ajustes/i)).toBeTruthy();
  });

  it('desligado não mostra o formulário de medidas nem liga o módulo sozinho', async () => {
    render(<EnergyScreen data={data} />);
    await screen.findByText(/o balanço está desligado/i);
    expect(screen.queryByLabelText(/peso \(kg\)/i)).toBeNull();
    expect(screen.queryByRole('region', { name: /balanço do dia/i })).toBeNull();
    expect(await data.energy.isEnabled()).toBe(false);
  });
});

// ---- medidas ------------------------------------------------------------------

describe('EnergyScreen — medidas pessoais', () => {
  it('registra o peso com a data escolhida (vírgula decimal)', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    preencher(within(medidas).getByLabelText(/peso \(kg\)/i), '72,5');
    preencher(within(medidas).getByLabelText(/data da pesagem/i), ANTEONTEM);
    fireEvent.click(within(medidas).getByRole('button', { name: /registrar peso/i }));

    await waitFor(async () => {
      const [peso] = await data.energy.listWeights();
      expect(peso?.weightGrams).toBe(72_500);
      expect(peso?.localDate).toBe(ANTEONTEM);
    });
  });

  it('a data da pesagem vem preenchida com hoje', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);
    expect((within(medidas).getByLabelText(/data da pesagem/i) as HTMLInputElement).value).toBe(HOJE);
  });

  it('mostra o histórico de peso com data', async () => {
    await ligar();
    await data.energy.addWeight(71_200, localToUtc(ANTEONTEM, '07:00', FUSO).utc, FUSO);
    await data.energy.addWeight(70_800, localToUtc(HOJE, '07:00', FUSO).utc, FUSO);
    render(<EnergyScreen data={data} />);

    const historico = await screen.findByRole('list', { name: /histórico de peso/i });
    const itens = await within(historico).findAllByRole('listitem');
    expect(itens).toHaveLength(2);
    expect(historico.textContent).toContain('71,2');
    expect(historico.textContent).toContain('70,8');
    expect(historico.textContent).toMatch(/14\/12/);
    expect(historico.textContent).toMatch(/16\/12/);
  });

  it('peso inválido mostra erro e não grava', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    preencher(within(medidas).getByLabelText(/peso \(kg\)/i), '0');
    fireEvent.click(within(medidas).getByRole('button', { name: /registrar peso/i }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    await esperarUmPouco();
    expect(await data.energy.listWeights()).toHaveLength(0);
  });

  it('salva altura, ano de nascimento, sexo da fórmula, nível de atividade e intensidade', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    preencher(within(medidas).getByLabelText(/altura \(cm\)/i), '165');
    preencher(within(medidas).getByLabelText(/ano de nascimento/i), '1988');
    escolher(within(medidas).getByLabelText(/sexo usado na fórmula/i), /masculino/i);
    escolher(within(medidas).getByLabelText(/nível de atividade/i), /em pé ou andando/i);
    escolher(within(medidas).getByLabelText(/intensidade do treino/i), /vigorosa/i);
    fireEvent.click(within(medidas).getByRole('button', { name: /salvar medidas/i }));

    await waitFor(async () => {
      const perfil = await data.energy.currentProfile(HOJE);
      expect(perfil).toMatchObject({
        effectiveFrom: HOJE,
        heightCm: 165,
        birthYear: 1988,
        sex: 'male',
        activityLevel: 'standing_walking',
        trainingIntensity: 'vigorous',
      });
    });
  });

  it('oferece os três níveis de atividade da H15', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);
    const opcoes = Array.from((within(medidas).getByLabelText(/nível de atividade/i) as HTMLSelectElement).options).map(
      (o) => o.textContent ?? '',
    );
    expect(opcoes.some((o) => /sentada a maior parte do dia/i.test(o))).toBe(true);
    expect(opcoes.some((o) => /em pé ou andando/i.test(o))).toBe(true);
    expect(opcoes.some((o) => /trabalho físico/i.test(o))).toBe(true);
  });

  it('o formulário vem preenchido com as medidas vigentes', async () => {
    await ligar();
    await data.energy.saveProfile(PERFIL, AGORA);
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    await waitFor(() => {
      expect((within(medidas).getByLabelText(/altura \(cm\)/i) as HTMLInputElement).value).toBe('170');
    });
    expect((within(medidas).getByLabelText(/ano de nascimento/i) as HTMLInputElement).value).toBe('1990');
    expect((within(medidas).getByLabelText(/sexo usado na fórmula/i) as HTMLSelectElement).value).toBe('female');
  });

  it('altura inválida mostra erro e não grava perfil', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);

    preencher(within(medidas).getByLabelText(/altura \(cm\)/i), 'abc');
    fireEvent.click(within(medidas).getByRole('button', { name: /salvar medidas/i }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    await esperarUmPouco();
    expect(await data.energy.currentProfile(HOJE)).toBeUndefined();
  });
});

// ---- o que falta ----------------------------------------------------------------

describe('EnergyScreen — o que falta para calcular', () => {
  it('sem dados, lista peso, altura, ano de nascimento, sexo e nível de atividade', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const falta = await secao(/o que falta para calcular/i);
    const texto = falta.textContent ?? '';
    expect(texto).toMatch(/peso/i);
    expect(texto).toMatch(/altura/i);
    expect(texto).toMatch(/ano de nascimento/i);
    expect(texto).toMatch(/sexo/i);
    expect(texto).toMatch(/nível de atividade/i);
  });

  it('só lista o que realmente falta (perfil salvo, sem peso)', async () => {
    await ligar();
    await data.energy.saveProfile(PERFIL, AGORA);
    render(<EnergyScreen data={data} />);
    const falta = await secao(/o que falta para calcular/i);
    await waitFor(() => expect(within(falta).getAllByRole('listitem')).toHaveLength(1));
    expect(falta.textContent).toMatch(/peso/i);
    expect(falta.textContent).not.toMatch(/altura/i);
  });

  it('registrar o peso atualiza a tela e some a pendência', async () => {
    await ligar();
    await data.energy.saveProfile(PERFIL, AGORA);
    render(<EnergyScreen data={data} />);
    const medidas = await secao(/^medidas/i);
    await secao(/o que falta para calcular/i);

    preencher(within(medidas).getByLabelText(/peso \(kg\)/i), '70');
    fireEvent.click(within(medidas).getByRole('button', { name: /registrar peso/i }));

    await waitFor(() => expect(screen.queryByRole('region', { name: /o que falta para calcular/i })).toBeNull());
  });

  it('com tudo informado, a seção não aparece', async () => {
    await ligarComPerfilEPeso();
    render(<EnergyScreen data={data} />);
    await secao(/balanço do dia/i);
    expect(screen.queryByRole('region', { name: /o que falta para calcular/i })).toBeNull();
  });
});

// ---- balanço do dia -------------------------------------------------------------

describe('EnergyScreen — balanço do dia', () => {
  it('mostra o balanço como FAIXA (de X a Y kcal) com o rótulo "estimativa"', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1800);
    await data.nutrition.markDayComplete(HOJE, true, AGORA);
    const dia = await data.energy.day(HOJE);
    if (dia.balance.status !== 'estimate') throw new Error('pré-condição: balanço calculável');

    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(num(dia.balance.status === 'estimate' ? dia.balance.balance.min : 0)));
    expect(balanco.textContent).toMatch(num(dia.balance.balance.max));
    expect(balanco.textContent).toMatch(/estimativa/i);
    expect(balanco.textContent).toMatch(/kcal/i);
    expect(balanco.textContent).not.toMatch(/ingestão incompleta/i);
  });

  it('mostra a ingestão informada e o gasto estimado como faixa', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1800);
    await data.nutrition.markDayComplete(HOJE, true, AGORA);
    const dia = await data.energy.day(HOJE);
    if (!dia.estimate.ok) throw new Error('pré-condição: estimativa calculável');

    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(num(1800)));
    expect(balanco.textContent).toMatch(num(dia.estimate.expenditure.min));
    expect(balanco.textContent).toMatch(num(dia.estimate.expenditure.max));
  });

  it('sem refeição no dia mostra "ingestão incompleta" e nenhuma faixa de balanço', async () => {
    await ligarComPerfilEPeso();
    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(/ingestão incompleta/i));
    expect(balanco.textContent).not.toMatch(/\bde\s+[-−]?[\d.]+\s+a\s+[-−]?[\d.]+\s*kcal/i);
  });

  it('com refeições mas sem marcar "dia completo", mostra "ingestão incompleta" junto da faixa', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1500);
    render(<EnergyScreen data={data} />);
    const balanco = await secao(/balanço do dia/i);
    await waitFor(() => expect(balanco.textContent).toMatch(/ingestão incompleta/i));
    expect(balanco.textContent).toMatch(/estimativa/i);
  });
});

// ---- fonte, premissas, margens, versão ---------------------------------------------

describe('EnergyScreen — fonte, premissas, margens e versão', () => {
  it('mostra Mifflin-St Jeor, o Compendium 2024, ±10%, ±25% e energy-model@1', async () => {
    await ligarComPerfilEPeso();
    render(<EnergyScreen data={data} />);
    const como = await secao(/como calculamos/i);
    const texto = como.textContent ?? '';
    expect(texto).toMatch(/Mifflin-St Jeor/);
    expect(texto).toMatch(/2024 Adult Compendium/i);
    expect(texto).toMatch(/±\s?10\s?%/);
    expect(texto).toMatch(/±\s?25\s?%/);
    expect(texto).toContain('energy-model@1');
  });

  it('lista as premissas da estimativa do dia', async () => {
    await ligarComPerfilEPeso();
    const dia = await data.energy.day(HOJE);
    if (!dia.estimate.ok) throw new Error('pré-condição: estimativa calculável');
    render(<EnergyScreen data={data} />);
    const como = await secao(/como calculamos/i);
    await waitFor(() => expect(como.textContent).toContain(dia.estimate.ok ? dia.estimate.assumptions[1] : '?'));
    for (const premissa of dia.estimate.assumptions) expect(como.textContent).toContain(premissa);
  });

  it('a fonte e a versão aparecem mesmo sem dados suficientes', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const como = await secao(/como calculamos/i);
    expect(como.textContent).toMatch(/Mifflin-St Jeor/);
    expect(como.textContent).toContain('energy-model@1');
  });

  it('mostra o texto fixo sobre os limites das estimativas populacionais', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    expect(await screen.findByText(/estimativas populacionais podem errar bastante/i)).toBeTruthy();
    const texto = document.body.textContent ?? '';
    expect(texto).toMatch(/condições de saúde/i);
    expect(texto).toMatch(/gravidez|lactação/i);
    expect(texto).toMatch(/orientação profissional/i);
    expect(texto).toMatch(/prevalecem/i);
  });
});

// ---- detalhamento do treino -----------------------------------------------------

describe('EnergyScreen — detalhamento do treino', () => {
  it('mostra tempo de trabalho, tempo de descanso, volume e kcal do treino concluído', async () => {
    await ligarComPerfilEPeso();
    await treinoDeHoje();
    const dia = await data.energy.day(HOJE);
    const [treino] = dia.trainings;
    if (!treino) throw new Error('pré-condição: treino do dia');
    expect(treino.energy.workSeconds).toBe(180);
    expect(treino.energy.restSeconds).toBe(120);

    render(<EnergyScreen data={data} />);
    const treinos = await secao(/treinos do dia/i);
    await waitFor(() => expect(treinos.textContent).toMatch(/tempo de trabalho/i));
    const texto = treinos.textContent ?? '';
    expect(texto).toMatch(/tempo de descanso/i);
    expect(texto).toMatch(/volume/i);
    expect(texto).toMatch(/3\s?min/);
    expect(texto).toMatch(/2\s?min/);
    expect(texto).toMatch(/1\.?800\s?kg/);
    expect(texto).toMatch(/kcal/i);
    expect(texto).toMatch(num(treino.energy.kcal.min));
    expect(texto).toMatch(num(treino.energy.kcal.max));
  });
});

// ---- calibração -------------------------------------------------------------------

describe('EnergyScreen — painel de calibração', () => {
  it('calibrado: mostra fórmula, observado como faixa, calibrado, confiança w, dias válidos e pesagens', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(CALIBRADO);
    const dia = await data.energy.day(HOJE);
    if (!dia.estimate.ok) throw new Error('pré-condição: estimativa calculável');

    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    await waitFor(() => expect(cal.textContent).toMatch(/gasto observado/i));
    const texto = cal.textContent ?? '';
    expect(texto).toMatch(/estimativa da fórmula/i);
    expect(texto).toMatch(num(dia.estimate.expenditure.min));
    expect(texto).toMatch(num(dia.estimate.expenditure.max));
    expect(texto).toMatch(num(1812));
    expect(texto).toMatch(num(2247));
    expect(texto).toMatch(/gasto calibrado/i);
    // atualizado na revisão T-113 v3: faixa calibrada = calibratedRange
    const { min: fMin, max: fMax } = dia.estimate.expenditure;
    const calibrada = calibratedRange({ min: fMin, max: fMax, point: (fMin + fMax) / 2 }, CALIBRADO);
    expect(texto).toMatch(num(calibrada.min));
    expect(texto).toMatch(num(calibrada.max));
    expect(texto).toMatch(/confiança \(w\)/i);
    expect(texto).toMatch(/50\s?%/);
    expect(texto).toMatch(/dias válidos\D*20/i);
    expect(texto).toMatch(/pesagens usadas\D*6/i);
    expect(texto).toContain('energy-model@1');
  });

  it('calibrado e sem pendências: não mostra a lista do que falta', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(CALIBRADO);
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    await waitFor(() => expect(cal.textContent).toMatch(/gasto observado/i));
    expect(within(cal).queryByRole('list', { name: /para melhorar a estimativa/i })).toBeNull();
  });

  it('insuficiente: avisa que ainda não há dados e mostra dias válidos e pesagens', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(insuficiente([{ kind: 'more_valid_days', remaining: 11 }], 3, 1));
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    await waitFor(() => expect(cal.textContent).toMatch(/ainda não há dados suficientes/i));
    expect(cal.textContent).toMatch(/dias válidos\D*3/i);
    expect(cal.textContent).toMatch(/pesagens usadas\D*1/i);
  });

  it('insuficiente: um texto neutro para cada tipo de pendência, na ordem recebida', async () => {
    await ligarComPerfilEPeso();
    const needs: DataNeed[] = [
      { kind: 'complete_profile' },
      { kind: 'weigh_in', missingThisWeek: 2 },
      { kind: 'mark_days_complete', pendingDates: ['2026-12-14', '2026-12-15'] },
      { kind: 'more_valid_days', remaining: 6 },
      { kind: 'more_weigh_ins', remaining: 3 },
      { kind: 'spread_weigh_ins', daysRemaining: 5 },
    ];
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(insuficiente(needs));
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    const lista = await within(cal).findByRole('list', { name: /para melhorar a estimativa/i });
    const itens = within(lista).getAllByRole('listitem').map((li) => li.textContent ?? '');

    expect(itens).toHaveLength(6);
    expect(itens[0]).toMatch(/medidas/i);
    expect(itens[1]).toMatch(/peso/i);
    expect(itens[1]).toMatch(/2 vezes/i);
    expect(itens[2]).toMatch(/dia completo|completas?/i);
    expect(itens[2]).toMatch(/14\/12/);
    expect(itens[2]).toMatch(/15\/12/);
    expect(itens[3]).toMatch(/faltam 6 dias válidos/i);
    expect(itens[4]).toMatch(/faltam 3 pesagens/i);
    expect(itens[5]).toMatch(/pesagens/i);
    expect(itens[5]).toMatch(/5 dias/i);
    expect(itens[5]).not.toMatch(/faltam 3 pesagens/i);

    for (const item of itens) {
      expect(item).not.toMatch(/!|precisa|deve|obrigat|atras|falhou|esqueceu/i);
    }
  });

  it('com dados reais e sem medidas, a pendência "completar medidas" aparece', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    const lista = await within(cal).findByRole('list', { name: /para melhorar a estimativa/i });
    expect(lista.textContent).toMatch(/medidas/i);
  });
});

// ---- histórico 7/30 ------------------------------------------------------------------

describe('EnergyScreen — histórico 7/30 dias', () => {
  it('começa em 7 dias: gráfico SVG e tabela com 7 linhas', async () => {
    await ligarComPerfilEPeso();
    render(<EnergyScreen data={data} />);
    const hist = await secao(/^histórico$/i);

    const sete = within(hist).getByRole('button', { name: /^7 dias$/i });
    expect(sete.getAttribute('aria-pressed')).toBe('true');
    expect(within(hist).getByRole('button', { name: /^30 dias$/i }).getAttribute('aria-pressed')).toBe('false');

    const figura = await within(hist).findByRole('figure');
    expect(within(figura).getByRole('img').tagName.toLowerCase()).toBe('svg');
    const tabela = within(figura).getByRole('table');
    await waitFor(() => expect(linhasDoCorpo(tabela)).toHaveLength(7));
  });

  it('a tabela tem colunas de ingestão, gasto estimado (faixa) e peso', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1800);
    const dia = await data.energy.day(HOJE);
    if (!dia.estimate.ok) throw new Error('pré-condição: estimativa calculável');
    render(<EnergyScreen data={data} />);
    const hist = await secao(/^histórico$/i);
    const tabela = await within(hist).findByRole('table');

    const cabecalhos = within(tabela)
      .getAllByRole('columnheader')
      .map((c) => c.textContent ?? '');
    expect(cabecalhos.some((c) => /ingestão/i.test(c))).toBe(true);
    expect(cabecalhos.some((c) => /gasto estimado/i.test(c))).toBe(true);
    expect(cabecalhos.some((c) => /peso/i.test(c))).toBe(true);

    await waitFor(() => expect(linhasDoCorpo(tabela)).toHaveLength(7));
    const hoje = linhasDoCorpo(tabela)[6] as HTMLElement;
    expect(hoje.textContent).toMatch(/16\/12/);
    expect(hoje.textContent).toMatch(num(1800));
    expect(hoje.textContent).toContain('70');
    expect(hoje.textContent).toMatch(/[–-]/);
    const svg = within(hist).getByRole('img');
    expect(svg.querySelector('[data-band="expenditure"]')).not.toBeNull();
    expect(svg.querySelector('[data-series="intake"]')).not.toBeNull();
    expect(svg.querySelector('[data-series="weight"]')).not.toBeNull();
  });

  it('alterna para 30 dias e volta para 7', async () => {
    await ligarComPerfilEPeso();
    render(<EnergyScreen data={data} />);
    const hist = await secao(/^histórico$/i);
    const trinta = within(hist).getByRole('button', { name: /^30 dias$/i });

    fireEvent.click(trinta);
    await waitFor(() => expect(linhasDoCorpo(within(hist).getByRole('table'))).toHaveLength(30));
    expect(trinta.getAttribute('aria-pressed')).toBe('true');
    expect(within(hist).getByRole('figure', { name: /30 dias/i })).toBeTruthy();

    fireEvent.click(within(hist).getByRole('button', { name: /^7 dias$/i }));
    await waitFor(() => expect(linhasDoCorpo(within(hist).getByRole('table'))).toHaveLength(7));
  });
});

// ---- proibições --------------------------------------------------------------------

describe('EnergyScreen — sem julgamento, previsão nem recomendação', () => {
  it('estado completo (balanço, treino, calibração, histórico) sem termos proibidos nem cor bom/ruim', async () => {
    await ligarComPerfilEPeso();
    await comer(HOJE, 1800);
    await data.nutrition.markDayComplete(HOJE, true, AGORA);
    await treinoDeHoje();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(CALIBRADO);
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    await waitFor(() => expect(cal.textContent).toMatch(/gasto observado/i));
    await secao(/treinos do dia/i);
    await secao(/^histórico$/i);
    semProibidos();
  });

  it('estado sem dados (pendências) também sem termos proibidos', async () => {
    await ligar();
    render(<EnergyScreen data={data} />);
    await secao(/o que falta para calcular/i);
    await secao(/calibração/i);
    semProibidos();
  });

  it('não mostra a inclinação do peso como previsão (nenhum "kg/semana" ou "kg/mês")', async () => {
    await ligarComPerfilEPeso();
    vi.spyOn(data.energy, 'calibration').mockResolvedValue(CALIBRADO);
    render(<EnergyScreen data={data} />);
    const cal = await secao(/calibração/i);
    await waitFor(() => expect(cal.textContent).toMatch(/gasto observado/i));
    expect(document.body.textContent).not.toMatch(/kg\s?\/\s?(semana|mês)|kg por (semana|mês)/i);
  });
});
