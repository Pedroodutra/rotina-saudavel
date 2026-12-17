// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc, utcToLocalDate } from '../../domain/time';
import { DEFAULT_PRESCRIPTION } from '../../domain/training/wizard';
import { MUSCLE_GROUP_LABELS, MUSCLE_GROUPS, muscleGroupOf, type MuscleGroup } from '../../domain/training/muscle-groups';
import type { ExerciseDefinition, TrainingPlan } from '../../domain/training/types';
import { TrainingScreen } from '../screens/training';
import { TrainingWizard } from './training-wizard';

/**
 * T-311 (H18, D3-7, D3-14): assistente de criação de treino, tela.
 * Contrato de UI assumido:
 * - O assistente é uma região "Assistente de treino" (também quando renderizado sozinho). Cada passo tem um título `h2`
 *   e o botão "Continuar" (o último, "Criar treino"). Erro de validação ⇒ `role="alert"`
 *   e o passo não avança.
 * - Passo 1 — título "Quantas vezes por semana?": campo "Vezes por semana" (<select> ou
 *   número, 2 a 7) e uma caixa por dia ("Segunda" … "Domingo"; aceita abreviação "Seg").
 * - Passo 2 — título com "Divisão": rádios "A", "AB", "ABC", "ABCD", "ABCDE" (o rótulo
 *   pode ter complemento, como "ABC (3 treinos)").
 * - Para cada treino, na ordem A, B, C…: passo 3 — título "Grupamentos do treino A",
 *   uma caixa por grupo (rótulos de MUSCLE_GROUP_LABELS) e os atalhos "Superiores" e
 *   "Inferiores" (caixa ou botão); passo 4 — título "Exercícios do treino A", o
 *   ExercisePicker (listas "Exercícios de Peito"…), o botão "Sugerir" e, para cada
 *   exercício escolhido, um grupo (`group`, ex.: <fieldset>) com o nome do exercício e
 *   os campos "Séries", "Repetições" e "Descanso (s)", já com o padrão 3 × 10, 90 s e o
 *   aviso "padrão, ajuste como quiser".
 * - Passo 5 — título com "Resumo": cada treino com os exercícios e os dias da semana;
 *   nenhum campo para digitar; botão "Criar treino".
 * - "Criar treino" salva o plano (`data.training.savePlan`) e chama `onCreated(plano)`.
 * - O mesmo exercício não entra duas vezes no mesmo treino: tocar de novo tira, e
 *   "Sugerir" não repete o que já foi escolhido. Em treinos diferentes, pode repetir.
 * - Na tela Treino, sem plano, o assistente aparece; "Montar divisão" continua.
 * O catálogo vem de `data.training.listExercises()` (a casca semeia o completo).
 */

// Quarta-feira, 16/12/2026, 18:00 no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '18:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;
let catalogo: ExerciseDefinition[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-assistente-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.training.ensureFullCatalog();
  catalogo = await data.training.listExercises();
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

// ---- ajudantes ----------------------------------------------------------------

const DIAS = { seg: /^seg/i, ter: /^ter/i, qua: /^qua/i, qui: /^qui/i, sex: /^sex/i, sab: /^s[aá]b/i, dom: /^dom/i } as const;
type Dia = keyof typeof DIAS;
const SEG_A_SEX: Dia[] = ['seg', 'ter', 'qua', 'qui', 'sex'];

function montar(onCreated = vi.fn()) {
  render(<TrainingWizard data={data} onCreated={onCreated} />);
  return onCreated;
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escape(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Título do passo, procurado só dentro do assistente (a tela Treino tem os seus próprios h2). */
async function titulo(nome: RegExp): Promise<HTMLElement> {
  const regiao = await screen.findByRole('region', { name: /assistente de treino/i });
  return within(regiao).findByRole('heading', { level: 2, name: nome });
}

function continuar(): void {
  fireEvent.click(screen.getByRole('button', { name: /^continuar$/i }));
}

/** Caixa ou botão (atalhos "Superiores"/"Inferiores" podem ser um ou outro). */
function tocar(nome: RegExp): void {
  fireEvent.click(screen.queryByRole('checkbox', { name: nome }) ?? screen.getByRole('button', { name: nome }));
}

async function passoDias(vezes: number, dias: readonly Dia[]): Promise<void> {
  await titulo(/quantas vezes por semana/i);
  preencher(screen.getByLabelText(/^vezes por semana$/i), String(vezes));
  for (const d of dias) fireEvent.click(screen.getByRole('checkbox', { name: DIAS[d] }));
  continuar();
}

async function passoDivisao(divisao: 'A' | 'AB' | 'ABC' | 'ABCD' | 'ABCDE'): Promise<void> {
  await titulo(/divisão/i);
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${divisao}\\b`) }));
  continuar();
}

function caixaDoGrupo(grupo: MuscleGroup): HTMLInputElement {
  return screen.getByRole('checkbox', { name: new RegExp(`^${escape(MUSCLE_GROUP_LABELS[grupo])}$`, 'i') }) as HTMLInputElement;
}

async function passoGrupos(letra: string, grupos: readonly MuscleGroup[]): Promise<void> {
  await titulo(new RegExp(`grupamentos do treino ${letra}`, 'i'));
  for (const g of grupos) fireEvent.click(caixaDoGrupo(g));
  continuar();
}

function caixaDoExercicio(nome: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: new RegExp(`^${escape(nome)}`, 'i') }) as HTMLInputElement;
}

async function noPassoExercicios(letra: string): Promise<void> {
  await titulo(new RegExp(`exercícios do treino ${letra}`, 'i'));
}

function sugerir(): void {
  fireEvent.click(screen.getByRole('button', { name: /^sugerir$/i }));
}

async function passoExercicios(letra: string, nomes: readonly string[] | 'sugerir'): Promise<void> {
  await noPassoExercicios(letra);
  if (nomes === 'sugerir') sugerir();
  else for (const n of nomes) fireEvent.click(caixaDoExercicio(n));
  continuar();
}

function campoDo(nome: string, campo: RegExp): HTMLInputElement {
  return within(screen.getByRole('group', { name: new RegExp(escape(nome), 'i') })).getByLabelText(campo) as HTMLInputElement;
}

async function criar(): Promise<void> {
  await titulo(/resumo/i);
  fireEvent.click(screen.getByRole('button', { name: /^criar treino$/i }));
}

/** Aceite H18: 5× seg–sex, ABC; A = peito + tríceps (escolhidos), B e C pelo "Sugerir". */
async function fluxoDoAceite(): Promise<void> {
  await passoDias(5, SEG_A_SEX);
  await passoDivisao('ABC');
  await passoGrupos('A', ['peito', 'triceps']);
  await passoExercicios('A', ['Supino reto com barra', 'Tríceps na polia com corda']);
  await passoGrupos('B', ['costas', 'biceps']);
  await passoExercicios('B', 'sugerir');
  await passoGrupos('C', ['quadriceps', 'posteriores']);
  await passoExercicios('C', 'sugerir');
}

async function planoSalvo(): Promise<TrainingPlan> {
  let plano: TrainingPlan | undefined;
  await waitFor(async () => {
    plano = await data.training.getActivePlan();
    expect(plano).toBeTruthy();
  });
  if (!plano) throw new Error('sem plano');
  return plano;
}

function grupoDe(id: string): MuscleGroup | undefined {
  const e = catalogo.find((x) => x.id === id);
  return e ? muscleGroupOf(e) : undefined;
}

function idsDoTreino(plano: TrainingPlan, letra: string): string[] {
  return plano.days.find((d) => d.label === letra)?.exercises.map((e) => e.exerciseId) ?? [];
}

/** Monta um plano A (um treino só, peito) e devolve os ids do treino A salvo. */
async function treinoUnicoDePeito(acoes: () => void): Promise<string[]> {
  montar();
  await passoDias(2, ['seg', 'qui']);
  await passoDivisao('A');
  await passoGrupos('A', ['peito']);
  await noPassoExercicios('A');
  acoes();
  continuar();
  await criar();
  return idsDoTreino(await planoSalvo(), 'A');
}

// ---- passo 1: vezes e dias -----------------------------------------------------

describe('TrainingWizard: passo 1, vezes por semana e dias', () => {
  it('começa perguntando quantas vezes por semana', async () => {
    montar();
    expect(await titulo(/quantas vezes por semana/i)).toBeTruthy();
  });

  it('oferece os 7 dias da semana', async () => {
    montar();
    await titulo(/quantas vezes por semana/i);
    for (const d of Object.values(DIAS)) expect(screen.getByRole('checkbox', { name: d })).toBeTruthy();
  });

  it('5 vezes com 4 dias marcados ⇒ erro e não avança', async () => {
    montar();
    await passoDias(5, ['seg', 'ter', 'qua', 'qui']);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /quantas vezes por semana/i })).toBeTruthy();
  });

  it('5 vezes de segunda a sexta ⇒ segue para a divisão', async () => {
    montar();
    await passoDias(5, SEG_A_SEX);
    expect(await titulo(/divisão/i)).toBeTruthy();
  });
});

// ---- passo 2: divisão -----------------------------------------------------------

describe('TrainingWizard: passo 2, divisão', () => {
  it('oferece A, AB, ABC, ABCD e ABCDE', async () => {
    montar();
    await passoDias(5, SEG_A_SEX);
    await titulo(/divisão/i);
    for (const d of ['A', 'AB', 'ABC', 'ABCD', 'ABCDE']) expect(screen.getByRole('radio', { name: new RegExp(`^${d}\\b`) })).toBeTruthy();
  });

  it('ABC ⇒ o próximo passo são os grupamentos do treino A', async () => {
    montar();
    await passoDias(5, SEG_A_SEX);
    await passoDivisao('ABC');
    expect(await titulo(/grupamentos do treino A/i)).toBeTruthy();
  });
});

// ---- passo 3: grupamentos -------------------------------------------------------

describe('TrainingWizard: passo 3, grupamentos de cada treino', () => {
  async function noPassoGrupos(): Promise<void> {
    montar();
    await passoDias(5, SEG_A_SEX);
    await passoDivisao('ABC');
    await titulo(/grupamentos do treino A/i);
  }

  it('oferece os 10 grupos, com Abdômen à parte', async () => {
    await noPassoGrupos();
    for (const g of MUSCLE_GROUPS) expect(caixaDoGrupo(g)).toBeTruthy();
  });

  it('"Superiores" marca peito, costas, ombros, bíceps e tríceps', async () => {
    await noPassoGrupos();
    tocar(/^superiores/i);
    for (const g of ['peito', 'costas', 'ombros', 'biceps', 'triceps'] as const) expect(caixaDoGrupo(g).checked).toBe(true);
  });

  it('"Superiores" não marca abdômen nem pernas', async () => {
    await noPassoGrupos();
    tocar(/^superiores/i);
    for (const g of ['abdomen', 'quadriceps', 'posteriores', 'gluteos', 'panturrilha'] as const) expect(caixaDoGrupo(g).checked).toBe(false);
  });

  it('"Inferiores" marca quadríceps, posteriores, glúteos e panturrilha, sem abdômen', async () => {
    await noPassoGrupos();
    tocar(/^inferiores/i);
    for (const g of ['quadriceps', 'posteriores', 'gluteos', 'panturrilha'] as const) expect(caixaDoGrupo(g).checked).toBe(true);
    expect(caixaDoGrupo('abdomen').checked).toBe(false);
  });

  it('sem nenhum grupo ⇒ erro e não avança', async () => {
    await noPassoGrupos();
    continuar();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /grupamentos do treino A/i })).toBeTruthy();
  });
});

// ---- passo 4: exercícios --------------------------------------------------------

describe('TrainingWizard: passo 4, exercícios dos grupos escolhidos', () => {
  async function noPassoExerciciosDoA(): Promise<void> {
    montar();
    await passoDias(5, SEG_A_SEX);
    await passoDivisao('ABC');
    await passoGrupos('A', ['peito', 'triceps']);
    await noPassoExercicios('A');
  }

  it('aceite H18: com Peito e Tríceps, só aparecem as listas de peito e de tríceps', async () => {
    await noPassoExerciciosDoA();
    const listas = screen.getAllByRole('list').map((l) => l.getAttribute('aria-label') ?? '').filter((n) => /^Exercícios de /.test(n));
    expect(listas).toEqual(['Exercícios de Peito', 'Exercícios de Tríceps']);
  });

  it('nenhum exercício de outro grupo aparece', async () => {
    await noPassoExerciciosDoA();
    const outros = catalogo.filter((e) => !['peito', 'triceps'].includes(muscleGroupOf(e) ?? ''));
    expect(caixaDoExercicio('Supino reto com barra')).toBeTruthy();
    for (const e of outros) expect(screen.queryByRole('checkbox', { name: new RegExp(`^${escape(e.name)}`, 'i') })).toBeNull();
  });

  it('tem busca e filtro de equipamento', async () => {
    await noPassoExerciciosDoA();
    expect(screen.getByLabelText(/buscar exercício/i)).toBeTruthy();
    expect(screen.getByLabelText(/^equipamento$/i)).toBeTruthy();
  });

  it('mostra o aviso "padrão, ajuste como quiser"', async () => {
    await noPassoExerciciosDoA();
    fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    expect(await screen.findByText(/padrão, ajuste como quiser/i)).toBeTruthy();
  });

  it('o exercício incluído vem com o padrão 3 × 10 e 90 s', async () => {
    await noPassoExerciciosDoA();
    fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    await screen.findByRole('group', { name: /supino reto com barra/i });
    expect(campoDo('Supino reto com barra', /^séries/i).value).toBe(String(DEFAULT_PRESCRIPTION.plannedSets));
    expect(campoDo('Supino reto com barra', /^repetições/i).value).toBe(String(DEFAULT_PRESCRIPTION.repMin));
    expect(campoDo('Supino reto com barra', /^descanso/i).value).toBe(String(DEFAULT_PRESCRIPTION.restSeconds));
  });

  it('o exercício incluído aparece marcado na lista', async () => {
    await noPassoExerciciosDoA();
    fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    await waitFor(() => expect(caixaDoExercicio('Supino reto com barra').checked).toBe(true));
  });

  it('sem nenhum exercício ⇒ erro e não avança', async () => {
    await noPassoExerciciosDoA();
    continuar();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /exercícios do treino A/i })).toBeTruthy();
  });

  it('"Sugerir" escolhe 1 ou 2 exercícios de cada grupo', async () => {
    await noPassoExerciciosDoA();
    sugerir();
    await waitFor(() => expect(screen.getAllByRole('checkbox', { checked: true }).length).toBeGreaterThan(0));
    const marcados = catalogo.filter((e) => screen.queryByRole('checkbox', { name: new RegExp(`^${escape(e.name)}`, 'i'), checked: true }));
    const porGrupo = (g: MuscleGroup) => marcados.filter((e) => muscleGroupOf(e) === g).length;
    expect(porGrupo('peito')).toBeGreaterThanOrEqual(1);
    expect(porGrupo('peito')).toBeLessThanOrEqual(2);
    expect(porGrupo('triceps')).toBeGreaterThanOrEqual(1);
    expect(porGrupo('triceps')).toBeLessThanOrEqual(2);
  });

  it('depois dos exercícios do A vêm os grupamentos do B', async () => {
    await noPassoExerciciosDoA();
    fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    continuar();
    expect(await titulo(/grupamentos do treino B/i)).toBeTruthy();
  });
});

// ---- o mesmo exercício não entra duas vezes no mesmo treino -----------------------

describe('TrainingWizard: o mesmo exercício não entra duas vezes no mesmo treino', () => {
  it('tocar de novo num exercício incluído o tira do treino', async () => {
    const ids = await treinoUnicoDePeito(() => {
      fireEvent.click(caixaDoExercicio('Supino reto com barra'));
      fireEvent.click(caixaDoExercicio('Voador na máquina'));
      fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    });
    expect(ids).toEqual(['cat-voador-maquina']);
  });

  it('"Sugerir" depois de escolher à mão não repete o escolhido', async () => {
    const ids = await treinoUnicoDePeito(() => {
      fireEvent.click(caixaDoExercicio('Supino reto com halteres'));
      sugerir();
    });
    expect(ids).toContain('cat-supino-reto-halteres');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('"Sugerir" duas vezes não duplica', async () => {
    const ids = await treinoUnicoDePeito(() => {
      sugerir();
      sugerir();
    });
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('o mesmo exercício pode estar em treinos diferentes (A e B)', async () => {
    montar();
    await passoDias(2, ['seg', 'qui']);
    await passoDivisao('AB');
    await passoGrupos('A', ['peito']);
    await passoExercicios('A', ['Supino reto com barra']);
    await passoGrupos('B', ['peito']);
    await passoExercicios('B', ['Supino reto com barra']);
    await criar();
    const plano = await planoSalvo();
    expect(idsDoTreino(plano, 'A')).toEqual(['cat-supino-reto-barra']);
    expect(idsDoTreino(plano, 'B')).toEqual(['cat-supino-reto-barra']);
  });
});

// ---- passo 5: resumo e criação -----------------------------------------------------

describe('TrainingWizard: resumo e "Criar treino"', () => {
  it('o resumo mostra cada treino com os seus exercícios', async () => {
    montar();
    await fluxoDoAceite();
    await titulo(/resumo/i);
    const regiao = screen.getByRole('region', { name: /assistente de treino/i });
    for (const t of [/treino A/i, /treino B/i, /treino C/i]) expect(within(regiao).getAllByText(t).length).toBeGreaterThan(0);
    expect(within(regiao).getByText(/supino reto com barra/i)).toBeTruthy();
    expect(within(regiao).getByText(/tríceps na polia com corda/i)).toBeTruthy();
  });

  it('o resumo mostra os dias da semana', async () => {
    montar();
    await fluxoDoAceite();
    await titulo(/resumo/i);
    const texto = screen.getByRole('region', { name: /assistente de treino/i }).textContent ?? '';
    expect(texto).toMatch(/seg/i);
    expect(texto).toMatch(/sex/i);
  });

  it('o resumo não tem campo para digitar', async () => {
    montar();
    await fluxoDoAceite();
    await titulo(/resumo/i);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
  });

  it('aceite H18: cria o plano com A, B e C, de segunda a sexta', async () => {
    montar();
    await fluxoDoAceite();
    await criar();
    const plano = await planoSalvo();
    expect(plano.days.map((d) => d.label)).toEqual(['A', 'B', 'C']);
    expect(plano.allowedWeekdays).toEqual([1, 2, 3, 4, 5]);
    expect(plano.isActive).toBe(true);
  });

  it('aceite H18: o treino A tem os exercícios escolhidos, só de peito e tríceps', async () => {
    montar();
    await fluxoDoAceite();
    await criar();
    const a = idsDoTreino(await planoSalvo(), 'A');
    expect(a).toEqual(['cat-supino-reto-barra', 'cat-triceps-corda']);
  });

  it('B e C, preenchidos pelo "Sugerir", só têm exercícios dos seus grupos', async () => {
    montar();
    await fluxoDoAceite();
    await criar();
    const plano = await planoSalvo();
    expect(idsDoTreino(plano, 'B').every((id) => ['costas', 'biceps'].includes(grupoDe(id) ?? ''))).toBe(true);
    expect(idsDoTreino(plano, 'C').every((id) => ['quadriceps', 'posteriores'].includes(grupoDe(id) ?? ''))).toBe(true);
    expect(idsDoTreino(plano, 'B').length).toBeGreaterThan(0);
    expect(idsDoTreino(plano, 'C').length).toBeGreaterThan(0);
  });

  it('cada exercício sai com o padrão 3 × 10, 90 s quando não foi ajustado', async () => {
    montar();
    await fluxoDoAceite();
    await criar();
    const [primeiro] = (await planoSalvo()).days[0]?.exercises ?? [];
    expect(primeiro).toMatchObject({ plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 });
  });

  it('o ajuste de séries e descanso vai para o plano', async () => {
    montar();
    await passoDias(2, ['seg', 'qui']);
    await passoDivisao('A');
    await passoGrupos('A', ['peito']);
    await noPassoExercicios('A');
    fireEvent.click(caixaDoExercicio('Supino reto com barra'));
    await screen.findByRole('group', { name: /supino reto com barra/i });
    preencher(campoDo('Supino reto com barra', /^séries/i), '4');
    preencher(campoDo('Supino reto com barra', /^descanso/i), '120');
    continuar();
    await criar();
    const [supino] = (await planoSalvo()).days[0]?.exercises ?? [];
    expect(supino).toMatchObject({ exerciseId: 'cat-supino-reto-barra', plannedSets: 4, restSeconds: 120 });
  });

  it('chama onCreated com o plano salvo', async () => {
    const onCreated = montar();
    await fluxoDoAceite();
    await criar();
    const plano = await planoSalvo();
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: plano.id })));
  });

  it('a fila do plano criado começa no A', async () => {
    montar();
    await fluxoDoAceite();
    await criar();
    await planoSalvo();
    // Quarta-feira está entre os dias marcados.
    const ocorrencia = await data.training.nextOccurrence(utcToLocalDate(AGORA, FUSO));
    expect(ocorrencia?.dayLabel).toBe('A');
  });

  it('tocar duas vezes em "Criar treino" cria um plano só', async () => {
    const onCreated = montar();
    await fluxoDoAceite();
    await titulo(/resumo/i);
    const botao = screen.getByRole('button', { name: /^criar treino$/i });
    fireEvent.click(botao);
    fireEvent.click(botao);
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(await db.trainingPlans.count()).toBe(1);
  });
});

// ---- na tela Treino -----------------------------------------------------------------

describe('TrainingScreen com o assistente (H18)', () => {
  it('sem plano, a aba Treino abre o assistente', async () => {
    render(<TrainingScreen data={data} />);
    expect(await screen.findByRole('region', { name: /assistente de treino/i })).toBeTruthy();
    expect(await titulo(/quantas vezes por semana/i)).toBeTruthy();
  });

  it('sem plano, "Montar divisão" continua disponível', async () => {
    render(<TrainingScreen data={data} />);
    await screen.findByRole('region', { name: /assistente de treino/i });
    expect(screen.getByRole('button', { name: /^montar divisão$/i })).toBeTruthy();
  });

  it('com plano ativo, o assistente não aparece', async () => {
    await data.training.savePlan({
      id: 'plano',
      name: 'A',
      revision: 1,
      days: [{ id: 'dia-a', label: 'A', exercises: [{ exerciseId: 'cat-supino-reto-barra', plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 }] }],
      allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
      isActive: true,
    });
    render(<TrainingScreen data={data} />);
    await screen.findByRole('heading', { level: 2, name: /próxima sessão/i });
    expect(screen.queryByRole('region', { name: /assistente de treino/i })).toBeNull();
  });

  it('aceite H18 ponta a ponta: depois de "Criar treino", a próxima sessão é o A e o assistente sai', async () => {
    render(<TrainingScreen data={data} />);
    await fluxoDoAceite();
    await criar();
    await waitFor(() => expect(screen.queryByRole('region', { name: /assistente de treino/i })).toBeNull());
    const proxima = screen.getByRole('region', { name: /próxima sessão/i });
    expect(within(proxima).getByText(/^A$/)).toBeTruthy();
  });

  it('o plano criado é editável como hoje: "Montar divisão" abre a montagem manual', async () => {
    render(<TrainingScreen data={data} />);
    await fluxoDoAceite();
    await criar();
    await waitFor(() => expect(screen.queryByRole('region', { name: /assistente de treino/i })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^montar divisão$/i }));
    expect(await screen.findByRole('heading', { level: 2, name: /^montar divisão$/i })).toBeTruthy();
  });
});
