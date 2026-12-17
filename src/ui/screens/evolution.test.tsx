// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import {
  describeStrengthChange,
  E1RM_FORMULA_LABEL,
  E1RM_FORMULA_VERSION,
  EVOLUTION_NOTE,
  JUDGMENT_WORDS,
} from '../../domain/evolution';
import type { SetLog, WorkoutSession } from '../../domain/training/types';
import type { IsoUtc, LocalDate } from '../../domain/types';
import { EvolutionScreen } from './evolution';

/**
 * T-327 (H25): tela de Evolução.
 * Contrato de UI assumido:
 * - `<section>` com `h1` "Evolução" e, sempre visível, o lembrete fixo `EVOLUTION_NOTE`.
 * - Partes como regiões com `h2`: "Força", "Peso" e "Constância". Cada uma tem o botão
 *   "Esconder <parte>"; escondida, a região some e fica o botão "Mostrar <parte>". A
 *   escolha é gravada em `profile.evolutionHidden` ('strength' | 'weight' | 'consistency')
 *   e vale na próxima abertura.
 * - Força: select "Exercício" com os exercícios que têm séries de carga; cada marca mostra
 *   a data (dd/mm), "40 kg × 10" e a força estimada em kg com a margem (±10%), a fórmula
 *   (`E1RM_FORMULA_LABEL`) e a versão (`E1RM_FORMULA_VERSION`); a frase de
 *   `describeStrengthChange`.
 * - Peso: só com o Balanço ligado (desligado ⇒ nem a região nem "Mostrar Peso"); uma
 *   linha por condição ("em jejum", "depois do treino"…) com a média móvel de 7 dias,
 *   pelo `TrendChart` (que traz a tabela equivalente).
 * - Constância: treinos feitos por semana e água média.
 * - Nenhuma palavra de `JUDGMENT_WORDS` e nenhuma classe de cor de alerta.
 */

const SP = 'America/Sao_Paulo';
const AGORA = '2026-12-16T15:00:00.000Z';
const SUPINO_ID = 'cat-supino-reto-halteres';
const SUPINO = 'Supino reto com halteres';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-tela-evolucao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-09-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: SP });
  await data.training.ensureCatalog();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

/** Meio-dia em São Paulo (UTC−3). */
function meioDia(dia: LocalDate): IsoUtc {
  return `${dia}T15:00:00.000Z`;
}

let indice = 0;
async function serie(dia: LocalDate, loadGrams: number, reps: number): Promise<void> {
  const sessionId = `sessao-${dia}-${++indice}`;
  const s: WorkoutSession = {
    id: sessionId,
    planId: 'plano',
    planRevisionSnapshot: 1,
    dayId: 'dia-a',
    dayLabelSnapshot: 'A',
    occurrenceKey: `ocorrencia-${sessionId}`,
    status: 'completed',
    startedAtUtc: meioDia(dia),
    endedAtUtc: meioDia(dia),
  };
  await db.workoutSessions.add(s);
  const set: SetLog = {
    id: `s-${indice}`,
    sessionId,
    exerciseId: SUPINO_ID,
    exerciseNameSnapshot: SUPINO,
    trackingModeSnapshot: 'weight_reps',
    setIndex: 1,
    loadGrams,
    reps,
    isWarmup: false,
    loggedAtUtc: meioDia(dia),
  };
  await db.setLogs.add(set);
}

/** Aceite H25: supino 40 kg × 10 em 01/10 e 50 kg × 8 em 26/11. */
async function aceiteSupino(): Promise<void> {
  await serie('2026-10-01', 40_000, 10);
  await serie('2026-11-26', 50_000, 8);
}

async function balancoComPesagens(): Promise<void> {
  await data.energy.enable(AGORA);
  await data.energy.addWeight(78_000, '2026-12-10T10:00:00.000Z', SP, 'fasting');
  await data.energy.addWeight(78_400, '2026-12-14T22:00:00.000Z', SP, 'post_workout');
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escolher(select: HTMLElement, texto: string): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => o.textContent?.trim() === texto);
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(select, opcao.value);
}

function texto(el: HTMLElement): string {
  return el.textContent?.replace(/\s+/g, ' ') ?? '';
}

function parte(nome: string): Promise<HTMLElement> {
  return screen.findByRole('region', { name: new RegExp(`^${nome}$`, 'i') });
}

/** Os exercícios carregam do banco: espera a opção aparecer antes de escolher. */
async function escolherExercicio(forca: HTMLElement): Promise<void> {
  const select = await within(forca).findByLabelText(/^exercício/i);
  await waitFor(() => escolher(select, SUPINO));
}

async function forcaDoSupino(): Promise<HTMLElement> {
  render(<EvolutionScreen data={data} />);
  const forca = await parte('Força');
  await escolherExercicio(forca);
  await waitFor(() => expect(texto(forca)).toMatch(/50 kg\s*×\s*8/));
  return forca;
}

describe('Evolução: a tela', () => {
  it('tem o título "Evolução" (h1)', async () => {
    render(<EvolutionScreen data={data} />);
    expect(await screen.findByRole('heading', { level: 1, name: /^evolução$/i })).toBeTruthy();
  });

  it('mostra o lembrete fixo sobre músculo e balança', async () => {
    render(<EvolutionScreen data={data} />);
    expect(await screen.findByText(EVOLUTION_NOTE)).toBeTruthy();
  });

  it('tem as partes Força e Constância (e Peso com o Balanço ligado)', async () => {
    await balancoComPesagens();
    render(<EvolutionScreen data={data} />);
    for (const nome of ['Força', 'Peso', 'Constância']) {
      const regiao = await parte(nome);
      expect(within(regiao).getByRole('heading', { level: 2, name: new RegExp(`^${nome}$`, 'i') })).toBeTruthy();
    }
  });
});

describe('Evolução → Força → Supino (aceite H25)', () => {
  it('o seletor de exercício lista o supino', async () => {
    await aceiteSupino();
    render(<EvolutionScreen data={data} />);
    const select = await within(await parte('Força')).findByLabelText(/^exercício/i);
    await waitFor(() => expect(Array.from((select as HTMLSelectElement).options).map((o) => o.textContent?.trim())).toContain(SUPINO));
  });

  it('mostra as duas marcas: 40 kg × 10 em 01/10 e 50 kg × 8 em 26/11', async () => {
    await aceiteSupino();
    const t = texto(await forcaDoSupino());
    expect(t).toMatch(/01\/10/);
    expect(t).toMatch(/40 kg\s*×\s*10/);
    expect(t).toMatch(/26\/11/);
    expect(t).toMatch(/50 kg\s*×\s*8/);
  });

  it('mostra a força estimada de cada marca (≈ 53,3 kg e ≈ 63,3 kg)', async () => {
    await aceiteSupino();
    const t = texto(await forcaDoSupino());
    expect(t).toMatch(/53([,.]\d+)?\s*kg/);
    expect(t).toMatch(/63([,.]\d+)?\s*kg/);
  });

  it('indica a fórmula, a versão e a margem', async () => {
    await aceiteSupino();
    const t = texto(await forcaDoSupino());
    expect(t).toContain(E1RM_FORMULA_LABEL);
    expect(t).toContain(E1RM_FORMULA_VERSION);
    expect(t).toMatch(/±\s*10\s*%/);
  });

  it('mostra a frase descritiva ("subiu de 40 para 50 kg em 8 semanas")', async () => {
    await aceiteSupino();
    const t = texto(await forcaDoSupino());
    expect(t).toMatch(/subiu de 40 para 50 kg em 8 semanas/);
    const marcas = await data.evolution.strength(SUPINO_ID);
    expect(t).toContain(describeStrengthChange(SUPINO, marcas) ?? '(sem frase)');
  });

  it('sem nenhuma série com carga, a Força não quebra e não oferece exercício', async () => {
    render(<EvolutionScreen data={data} />);
    const forca = await parte('Força');
    expect(within(forca).queryByRole('option', { name: SUPINO })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Evolução: só descreve, nunca julga', () => {
  function palavrasDeJulgamento(t: string): string[] {
    return JUDGMENT_WORDS.filter((p) => new RegExp(`(^|[^\\p{L}])${p}([^\\p{L}]|$)`, 'iu').test(t));
  }

  it('com o aceite do supino e as pesagens, nenhum adjetivo de avaliação na tela', async () => {
    await aceiteSupino();
    await balancoComPesagens();
    await forcaDoSupino();
    await parte('Peso');
    await parte('Constância');
    expect(palavrasDeJulgamento(texto(document.body))).toEqual([]);
  });

  it('carga que desceu também é só descrita ("desceu")', async () => {
    await serie('2026-10-01', 50_000, 8);
    await serie('2026-11-26', 40_000, 10);
    render(<EvolutionScreen data={data} />);
    const forca = await parte('Força');
    await escolherExercicio(forca);
    await waitFor(() => expect(texto(forca)).toMatch(/desceu de 50 para 40 kg/));
    expect(palavrasDeJulgamento(texto(document.body))).toEqual([]);
  });

  it('nenhuma classe de cor de alerta (perigo, aviso, sucesso)', async () => {
    await aceiteSupino();
    await balancoComPesagens();
    await forcaDoSupino();
    await parte('Peso');
    const classes = Array.from(document.body.querySelectorAll('[class]')).flatMap((el) => Array.from(el.classList));
    expect(classes.filter((c) => /danger|warning|success|error|alerta|perigo|sucesso|ruim|bom/i.test(c))).toEqual([]);
  });
});

describe('Evolução: Peso', () => {
  it('com o Balanço desligado, a parte Peso não aparece (nem "Mostrar Peso")', async () => {
    render(<EvolutionScreen data={data} />);
    await parte('Força');
    expect(screen.queryByRole('region', { name: /^peso$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /peso/i })).toBeNull();
  });

  it('com o Balanço ligado, uma linha por condição com a média móvel de 7 dias', async () => {
    await balancoComPesagens();
    render(<EvolutionScreen data={data} />);
    const peso = await parte('Peso');
    await waitFor(() => expect(texto(peso)).toMatch(/em jejum/i));
    expect(texto(peso)).toMatch(/depois do treino/i);
    expect(texto(peso)).toMatch(/média móvel/i);
  });

  it('reusa o gráfico com a tabela equivalente (os valores aparecem em kg)', async () => {
    await balancoComPesagens();
    render(<EvolutionScreen data={data} />);
    const peso = await parte('Peso');
    await waitFor(() => expect(within(peso).getAllByRole('table').length).toBeGreaterThan(0));
    expect(texto(peso)).toMatch(/78,4/);
  });
});

describe('Evolução: Constância', () => {
  it('mostra os treinos feitos na semana e a água média', async () => {
    await serie('2026-12-14', 40_000, 10);
    await data.water.addLog({ amountMl: 1500, occurredAtUtc: meioDia('2026-12-14'), timeZoneId: SP, source: 'manual' });
    render(<EvolutionScreen data={data} />);
    const constancia = await parte('Constância');
    await waitFor(() => expect(texto(constancia)).toMatch(/1 treino/i));
    expect(texto(constancia)).toMatch(/água média/i);
    expect(texto(constancia)).toMatch(/1\.500 ml/);
  });
});

describe('Evolução: esconder partes', () => {
  it('"Esconder Peso" tira a parte Peso da tela e deixa a Força', async () => {
    await balancoComPesagens();
    render(<EvolutionScreen data={data} />);
    fireEvent.click(within(await parte('Peso')).getByRole('button', { name: /^esconder peso$/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^peso$/i })).toBeNull());
    expect(await parte('Força')).toBeTruthy();
  });

  it('a escolha fica gravada no perfil (evolutionHidden)', async () => {
    await balancoComPesagens();
    render(<EvolutionScreen data={data} />);
    fireEvent.click(within(await parte('Peso')).getByRole('button', { name: /^esconder peso$/i }));
    await waitFor(async () => expect((await data.profile.get())?.evolutionHidden).toEqual(['weight']));
  });

  it('na próxima abertura, a parte continua escondida', async () => {
    await balancoComPesagens();
    await db.profile.update('singleton', { evolutionHidden: ['weight'] });
    render(<EvolutionScreen data={data} />);
    await parte('Força');
    expect(await screen.findByRole('button', { name: /^mostrar peso$/i })).toBeTruthy();
    expect(screen.queryByRole('region', { name: /^peso$/i })).toBeNull();
  });

  it('"Mostrar Força" traz a parte de volta e tira da lista gravada', async () => {
    await db.profile.update('singleton', { evolutionHidden: ['strength', 'consistency'] });
    render(<EvolutionScreen data={data} />);
    fireEvent.click(await screen.findByRole('button', { name: /^mostrar força$/i }));
    expect(await parte('Força')).toBeTruthy();
    await waitFor(async () => expect((await data.profile.get())?.evolutionHidden).toEqual(['consistency']));
  });

  it('escondendo tudo, o lembrete fixo continua', async () => {
    await balancoComPesagens();
    await db.profile.update('singleton', { evolutionHidden: ['strength', 'weight', 'consistency'] });
    render(<EvolutionScreen data={data} />);
    await screen.findByRole('button', { name: /^mostrar força$/i });
    expect(screen.queryByRole('region', { name: /^(força|peso|constância)$/i })).toBeNull();
    expect(screen.getByText(EVOLUTION_NOTE)).toBeTruthy();
  });

  it('falha ao gravar a escolha ⇒ aviso', async () => {
    render(<EvolutionScreen data={data} />);
    const forca = await parte('Força');
    vi.spyOn(data.profile, 'update').mockRejectedValue(new Error('disco cheio'));
    fireEvent.click(within(forca).getByRole('button', { name: /^esconder força$/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

