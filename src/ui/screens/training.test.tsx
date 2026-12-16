// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { INITIAL_EXERCISES } from '../../data/seed/exercises';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { PlanExercise, TrainingPlan } from '../../domain/training/types';
import { TrainingScreen } from './training';

// Quarta-feira, 16/12/2026, 18:00 no fuso do aparelho.
const HOJE = '2026-12-16';
const ONTEM = '2026-12-15';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '18:00', FUSO).utc;
const SUPINO_ID = 'cat-supino-reto-halteres';
const SUPINO = 'Supino reto com halteres';
const PRANCHA_ID = 'cat-prancha-frontal';
const PRANCHA = 'Prancha frontal';
const TODOS_OS_DIAS: TrainingPlan['allowedWeekdays'] = [0, 1, 2, 3, 4, 5, 6];

let db: RotinaDB;
let data: DataLayer;

beforeEach(() => {
  // Só o relógio (Date) é falso: o IndexedDB e o setInterval continuam de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-treino-${crypto.randomUUID()}`);
  data = createDataLayer(db);
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

function supino(extra: Partial<PlanExercise> = {}): PlanExercise {
  return { exerciseId: SUPINO_ID, plannedSets: 3, repMin: 8, repMax: 12, restSeconds: 90, ...extra };
}

/** Divisão ABC, todos os dias permitidos, supino em cada dia. */
function planoABC(): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    days: [
      { id: 'dia-a', label: 'Treino A', exercises: [supino()] },
      { id: 'dia-b', label: 'Treino B', exercises: [supino()] },
      { id: 'dia-c', label: 'Treino C', exercises: [supino()] },
    ],
    allowedWeekdays: TODOS_OS_DIAS,
    isActive: true,
  };
}

/** Plano de um dia só: depois de concluir, a próxima sessão é o mesmo dia de novo. */
function planoUnico(exercises: PlanExercise[] = [supino()]): TrainingPlan {
  return {
    id: 'plano-unico',
    name: 'Full body',
    revision: 1,
    days: [{ id: 'dia-unico', label: 'Corpo inteiro', exercises }],
    allowedWeekdays: TODOS_OS_DIAS,
    isActive: true,
  };
}

async function prepararPlano(plano: TrainingPlan): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(plano);
}

/** Grava uma sessão de ontem já concluída com as séries dadas (ordem = ordem de registro). */
async function sessaoDeOntem(series: Array<{ loadGrams: number; reps: number; isWarmup?: boolean }>): Promise<void> {
  const ocorrencia = await data.training.nextOccurrence(ONTEM);
  if (!ocorrencia) throw new Error('sem ocorrência');
  const inicio = localToUtc(ONTEM, '18:00', FUSO).utc;
  const sessao = await data.training.startSession(ocorrencia, inicio);
  for (const [i, serie] of series.entries()) {
    await data.training.addSet({
      sessionId: sessao.id,
      exerciseId: SUPINO_ID,
      exerciseNameSnapshot: SUPINO,
      trackingModeSnapshot: 'weight_reps',
      setIndex: i + 1,
      loadGrams: serie.loadGrams,
      reps: serie.reps,
      isWarmup: serie.isWarmup ?? false,
      loggedAtUtc: new Date(Date.parse(inicio) + (i + 1) * 60_000).toISOString(),
    });
  }
  await data.training.closeOccurrence(ocorrencia.occurrenceKey, 'completed', inicio);
}

async function avancos(planId: string): Promise<number | undefined> {
  return (await db.trainingQueue.get(planId))?.advanceCount;
}

/** Muda o valor de um campo e dispara input + change (Preact pode ouvir qualquer um). */
function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

/** Escolhe a opção de um <select> pelo texto visível. */
function escolher(select: HTMLElement, texto: string): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => o.textContent?.includes(texto));
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(select, opcao.value);
}

function proximaSessao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /próxima sessão/i });
}

/** Abre a tela, espera a próxima sessão e toca "Iniciar treino". */
async function iniciarTreino(): Promise<void> {
  render(<TrainingScreen data={data} />);
  const regiao = await proximaSessao();
  fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
}

/** Grupo do registrador de séries de um exercício (fieldset/legend ou role=group com o nome). */
function grupoDoExercicio(nome: string): Promise<HTMLElement> {
  return screen.findByRole('group', { name: nome });
}

async function confirmarNoDialogo(): Promise<void> {
  const dialogo = await screen.findByRole('dialog');
  fireEvent.click(within(dialogo).getByRole('button', { name: /confirmar/i }));
}

describe('TrainingScreen — catálogo de exercícios (H5)', () => {
  it('ao abrir a tela semeia o catálogo inicial no banco', async () => {
    render(<TrainingScreen data={data} />);

    await waitFor(async () => expect(await db.exercises.count()).toBe(INITIAL_EXERCISES.length));
  });

  it('mostra os exercícios do catálogo inicial na lista de exercícios', async () => {
    render(<TrainingScreen data={data} />);

    const lista = await screen.findByRole('list', { name: /exercícios/i });
    await waitFor(() => {
      expect(lista.textContent).toContain(SUPINO);
      expect(lista.textContent).toContain(PRANCHA);
    });
  });

  it('criar exercício próprio grava com builtIn falso e o tipo de registro escolhido', async () => {
    render(<TrainingScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /novo exercício/i }));
    preencher(await screen.findByRole('textbox', { name: /nome do exercício/i }), 'Elevação lateral');
    escolher(screen.getByRole('combobox', { name: /tipo de registro/i }), 'Carga e repetições');
    fireEvent.click(screen.getByRole('button', { name: /salvar exercício/i }));

    await waitFor(async () => {
      const proprio = (await db.exercises.toArray()).find((e) => e.name === 'Elevação lateral');
      expect(proprio).toMatchObject({ builtIn: false, trackingMode: 'weight_reps' });
    });
  });

  it('o exercício próprio criado aparece na lista de exercícios', async () => {
    render(<TrainingScreen data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /novo exercício/i }));
    preencher(await screen.findByRole('textbox', { name: /nome do exercício/i }), 'Elevação lateral');
    escolher(screen.getByRole('combobox', { name: /tipo de registro/i }), 'Carga e repetições');
    fireEvent.click(screen.getByRole('button', { name: /salvar exercício/i }));

    const lista = await screen.findByRole('list', { name: /exercícios/i });
    await waitFor(() => expect(lista.textContent).toContain('Elevação lateral'));
  });
});

describe('TrainingScreen — montar divisão (H5)', () => {
  /** Preenche o dia N (fieldset "Dia N") com um exercício. */
  async function preencherDia(n: number, nomeDoDia: string): Promise<void> {
    const dia = await screen.findByRole('group', { name: `Dia ${n}` });
    preencher(within(dia).getByRole('textbox', { name: /nome do dia/i }), nomeDoDia);
    fireEvent.click(within(dia).getByRole('button', { name: /adicionar exercício/i }));
    const combo = await within(dia).findByRole('combobox', { name: /exercício/i });
    await waitFor(() => escolher(combo, SUPINO));
    preencher(within(dia).getByRole('spinbutton', { name: /séries/i }), '3');
    preencher(within(dia).getByRole('spinbutton', { name: /reps mínimas/i }), '8');
    preencher(within(dia).getByRole('spinbutton', { name: /reps máximas/i }), '12');
    preencher(within(dia).getByRole('spinbutton', { name: /descanso/i }), '90');
  }

  async function montarDivisaoAB(): Promise<void> {
    render(<TrainingScreen data={data} />);
    fireEvent.click(await screen.findByRole('button', { name: /montar divisão/i }));
    preencher(await screen.findByRole('textbox', { name: /nome da divisão/i }), 'AB');
    fireEvent.click(screen.getByRole('button', { name: /adicionar dia/i }));
    await preencherDia(1, 'Peito');
    fireEvent.click(screen.getByRole('button', { name: /adicionar dia/i }));
    await preencherDia(2, 'Pernas');
    fireEvent.click(screen.getByRole('button', { name: /salvar divisão/i }));
  }

  it('salvar grava o plano ativo com dias nomeados na ordem', async () => {
    await montarDivisaoAB();

    await waitFor(async () => {
      const plano = await data.training.getActivePlan();
      expect(plano?.name).toBe('AB');
      expect(plano?.days.map((d) => d.label)).toEqual(['Peito', 'Pernas']);
    });
  });

  it('cada dia guarda exercício, séries, faixa de reps e descanso', async () => {
    await montarDivisaoAB();

    await waitFor(async () => {
      const plano = await data.training.getActivePlan();
      expect(plano?.days[0]?.exercises).toEqual([
        expect.objectContaining({ exerciseId: SUPINO_ID, plannedSets: 3, repMin: 8, repMax: 12, restSeconds: 90 }),
      ]);
    });
  });

  it('depois de salvar, a próxima sessão é o primeiro dia da divisão', async () => {
    await montarDivisaoAB();

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Peito'));
  });
});

describe('TrainingScreen — próxima sessão (H5)', () => {
  it('mostra só a próxima sessão da fila: A aparece, B e C não', async () => {
    await prepararPlano(planoABC());
    render(<TrainingScreen data={data} />);

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Treino A'));
    expect(regiao.textContent).not.toContain('Treino B');
    expect(regiao.textContent).not.toContain('Treino C');
  });

  it('existe um único botão "Iniciar treino"', async () => {
    await prepararPlano(planoABC());
    render(<TrainingScreen data={data} />);

    await within(await proximaSessao()).findByRole('button', { name: /iniciar treino/i });
    expect(screen.getAllByRole('button', { name: /iniciar treino/i })).toHaveLength(1);
  });

  it('iniciar treino cria uma sessão em andamento para a ocorrência atual', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    await waitFor(async () => {
      const sessoes = await db.workoutSessions.toArray();
      expect(sessoes).toHaveLength(1);
      expect(sessoes[0]).toMatchObject({ status: 'in_progress', dayLabelSnapshot: 'Treino A' });
    });
  });

  it('a sessão iniciada mostra o registrador de séries de cada exercício do dia', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    expect(await grupoDoExercicio(SUPINO)).toBeTruthy();
  });
});

describe('TrainingScreen — registrar séries (H5)', () => {
  it('pré-preenche carga e repetições com os últimos valores de trabalho (ignora aquecimento)', async () => {
    await prepararPlano(planoUnico());
    await sessaoDeOntem([
      { loadGrams: 20_000, reps: 10 },
      { loadGrams: 10_000, reps: 15, isWarmup: true },
    ]);
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    await waitFor(() => {
      expect((within(grupo).getByRole('spinbutton', { name: /carga/i }) as HTMLInputElement).value).toBe('20');
      expect((within(grupo).getByRole('spinbutton', { name: /repetições/i }) as HTMLInputElement).value).toBe('10');
    });
  });

  it('registrar série grava a carga em gramas e as repetições informadas', async () => {
    await prepararPlano(planoUnico());
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    preencher(within(grupo).getByRole('spinbutton', { name: /carga/i }), '22.5');
    preencher(within(grupo).getByRole('spinbutton', { name: /repetições/i }), '9');
    fireEvent.click(within(grupo).getByRole('button', { name: /registrar série/i }));

    await waitFor(async () => {
      const series = await db.setLogs.toArray();
      expect(series).toHaveLength(1);
      expect(series[0]).toMatchObject({ exerciseId: SUPINO_ID, loadGrams: 22_500, reps: 9, isWarmup: false });
    });
  });

  it('marcar "Aquecimento" grava a série como aquecimento', async () => {
    await prepararPlano(planoUnico());
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    preencher(within(grupo).getByRole('spinbutton', { name: /carga/i }), '10');
    preencher(within(grupo).getByRole('spinbutton', { name: /repetições/i }), '15');
    fireEvent.click(within(grupo).getByRole('checkbox', { name: /aquecimento/i }));
    fireEvent.click(within(grupo).getByRole('button', { name: /registrar série/i }));

    await waitFor(async () => {
      const series = await db.setLogs.toArray();
      expect(series).toHaveLength(1);
      expect(series[0]?.isWarmup).toBe(true);
    });
  });

  it('exercício por duração mostra o campo de duração e não pede carga nem repetições', async () => {
    await prepararPlano(planoUnico([{ exerciseId: PRANCHA_ID, plannedSets: 3, restSeconds: 60 }]));
    await iniciarTreino();

    const grupo = await grupoDoExercicio(PRANCHA);
    expect(within(grupo).getByRole('spinbutton', { name: /duração/i })).toBeTruthy();
    expect(within(grupo).queryByRole('spinbutton', { name: /carga/i })).toBeNull();
    expect(within(grupo).queryByRole('spinbutton', { name: /repetições/i })).toBeNull();
  });
});

describe('TrainingScreen — concluir, pular e descartar (H5)', () => {
  it('concluir pede confirmação e não avança a fila antes de confirmar', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await avancos('plano-abc')).toBe(0);
  });

  it('cancelar a confirmação de concluir não avança a fila', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.click(within(dialogo).getByRole('button', { name: /cancelar/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await avancos('plano-abc')).toBe(0);
    expect((await db.workoutSessions.toArray())[0]?.status).toBe('in_progress');
  });

  it('confirmar a conclusão fecha a sessão como concluída e mostra o Treino B como próximo', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));
    await confirmarNoDialogo();

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Treino B'));
    expect(await avancos('plano-abc')).toBe(1);
    expect((await db.workoutSessions.toArray()).map((s) => s.status)).toEqual(['completed']);
  });

  it('tocar duas vezes em confirmar a conclusão avança a fila uma única vez', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));
    const confirmar = within(await screen.findByRole('dialog')).getByRole('button', { name: /confirmar/i });
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Treino B'));
    expect(await avancos('plano-abc')).toBe(1);
  });

  it('pular pede confirmação e não avança a fila antes de confirmar', async () => {
    await prepararPlano(planoABC());
    render(<TrainingScreen data={data} />);

    fireEvent.click(await within(await proximaSessao()).findByRole('button', { name: /pular treino/i }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await avancos('plano-abc')).toBe(0);
  });

  it('confirmar o pulo registra a sessão como pulada e mostra o Treino B como próximo', async () => {
    await prepararPlano(planoABC());
    render(<TrainingScreen data={data} />);

    fireEvent.click(await within(await proximaSessao()).findByRole('button', { name: /pular treino/i }));
    await confirmarNoDialogo();

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Treino B'));
    expect(await avancos('plano-abc')).toBe(1);
    expect((await db.workoutSessions.toArray()).map((s) => s.status)).toEqual(['skipped']);
  });

  it('descartar a sessão não avança a fila e o Treino A continua como próximo', async () => {
    await prepararPlano(planoABC());
    await iniciarTreino();

    fireEvent.click(await screen.findByRole('button', { name: /descartar sessão/i }));
    await confirmarNoDialogo();

    const regiao = await proximaSessao();
    await waitFor(() => expect(regiao.textContent).toContain('Treino A'));
    expect(await avancos('plano-abc')).toBe(0);
    expect((await db.workoutSessions.toArray()).map((s) => s.status)).toEqual(['discarded']);
  });
});

describe('TrainingScreen — timer de descanso (H5)', () => {
  async function registrarSerieDeTrabalho(): Promise<void> {
    const grupo = await grupoDoExercicio(SUPINO);
    preencher(within(grupo).getByRole('spinbutton', { name: /carga/i }), '20');
    preencher(within(grupo).getByRole('spinbutton', { name: /repetições/i }), '10');
    fireEvent.click(within(grupo).getByRole('button', { name: /registrar série/i }));
  }

  it('registrar série inicia o descanso do plano, gravando início e fim absolutos', async () => {
    await prepararPlano(planoUnico([supino({ restSeconds: 90 })]));
    await iniciarTreino();
    await registrarSerieDeTrabalho();

    await waitFor(async () => {
      expect(await data.training.getRunningRestTimer()).toEqual({
        startedAtUtc: AGORA,
        endsAtUtc: new Date(Date.parse(AGORA) + 90_000).toISOString(),
      });
    });
  });

  it('mostra o tempo restante do descanso em mm:ss', async () => {
    await prepararPlano(planoUnico([supino({ restSeconds: 90 })]));
    await iniciarTreino();
    await registrarSerieDeTrabalho();

    const timer = await screen.findByRole('timer', { name: /descanso/i });
    await waitFor(() => expect(timer.textContent).toContain('01:30'));
  });

  it('o tempo restante acompanha o relógio (calculado pelo fim, não por contagem)', async () => {
    await prepararPlano(planoUnico([supino({ restSeconds: 90 })]));
    await iniciarTreino();
    await registrarSerieDeTrabalho();
    const timer = await screen.findByRole('timer', { name: /descanso/i });
    await waitFor(() => expect(timer.textContent).toContain('01:30'));

    vi.setSystemTime(new Date(Date.parse(AGORA) + 30_000));

    await waitFor(() => expect(screen.getByRole('timer', { name: /descanso/i }).textContent).toContain('01:00'), {
      timeout: 3000,
    });
  });

  it('depois do fim mostra 00:00 e "Descanso concluído", sem tempo extra', async () => {
    await prepararPlano(planoUnico([supino({ restSeconds: 90 })]));
    await iniciarTreino();
    await registrarSerieDeTrabalho();
    await screen.findByRole('timer', { name: /descanso/i });

    vi.setSystemTime(new Date(Date.parse(AGORA) + 300_000));

    await waitFor(
      () => {
        const timer = screen.getByRole('timer', { name: /descanso/i });
        expect(timer.textContent).toContain('00:00');
        expect(timer.textContent).not.toMatch(/-|\+/);
        expect(document.body.textContent).toMatch(/descanso concluído/i);
      },
      { timeout: 3000 },
    );
  });

  it('ao voltar à tela depois do fim do descanso mostra 00:00 e "Descanso concluído"', async () => {
    await prepararPlano(planoUnico([supino({ restSeconds: 90 })]));
    const ocorrencia = await data.training.nextOccurrence(HOJE);
    if (!ocorrencia) throw new Error('sem ocorrência');
    const inicio = new Date(Date.parse(AGORA) - 600_000).toISOString();
    const sessao = await data.training.startSession(ocorrencia, inicio);
    await data.training.startRestTimer(sessao.id, {
      startedAtUtc: inicio,
      endsAtUtc: new Date(Date.parse(inicio) + 90_000).toISOString(),
    });

    render(<TrainingScreen data={data} />);

    const timer = await screen.findByRole('timer', { name: /descanso/i });
    await waitFor(() => expect(timer.textContent).toContain('00:00'));
    expect(document.body.textContent).toMatch(/descanso concluído/i);
  });
});

describe('TrainingScreen — sugestão de progressão (H5)', () => {
  /** Ontem: 3 séries de 20 kg × 12 (topo da faixa 8–12) ⇒ sugere 22 kg. */
  async function prepararProgressao(): Promise<void> {
    await prepararPlano(planoUnico([supino({ plannedSets: 3, repMin: 8, repMax: 12 })]));
    await sessaoDeOntem([
      { loadGrams: 20_000, reps: 12 },
      { loadGrams: 20_000, reps: 12 },
      { loadGrams: 20_000, reps: 12 },
    ]);
  }

  it('sugere subir a carga com botões "Aceitar" e "Recusar"', async () => {
    await prepararProgressao();
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    await waitFor(() => expect(grupo.textContent).toContain('22 kg'));
    expect(within(grupo).getByRole('button', { name: /aceitar/i })).toBeTruthy();
    expect(within(grupo).getByRole('button', { name: /recusar/i })).toBeTruthy();
  });

  it('a sugestão não é aplicada sozinha: a carga continua com o último valor', async () => {
    await prepararProgressao();
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    await within(grupo).findByRole('button', { name: /aceitar/i });
    expect((within(grupo).getByRole('spinbutton', { name: /carga/i }) as HTMLInputElement).value).toBe('20');
  });

  it('aceitar a sugestão preenche a carga sugerida', async () => {
    await prepararProgressao();
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    fireEvent.click(await within(grupo).findByRole('button', { name: /aceitar/i }));

    await waitFor(() =>
      expect((within(grupo).getByRole('spinbutton', { name: /carga/i }) as HTMLInputElement).value).toBe('22'),
    );
  });

  it('recusar a sugestão a esconde e mantém a carga anterior', async () => {
    await prepararProgressao();
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    fireEvent.click(await within(grupo).findByRole('button', { name: /recusar/i }));

    await waitFor(() => expect(within(grupo).queryByRole('button', { name: /aceitar/i })).toBeNull());
    expect((within(grupo).getByRole('spinbutton', { name: /carga/i }) as HTMLInputElement).value).toBe('20');
  });

  it('sem repetições no topo da faixa não há sugestão de progressão', async () => {
    await prepararPlano(planoUnico([supino({ plannedSets: 3, repMin: 8, repMax: 12 })]));
    await sessaoDeOntem([
      { loadGrams: 20_000, reps: 12 },
      { loadGrams: 20_000, reps: 11 },
      { loadGrams: 20_000, reps: 10 },
    ]);
    await iniciarTreino();

    const grupo = await grupoDoExercicio(SUPINO);
    await waitFor(() =>
      expect((within(grupo).getByRole('spinbutton', { name: /carga/i }) as HTMLInputElement).value).toBe('20'),
    );
    expect(within(grupo).queryByRole('button', { name: /aceitar/i })).toBeNull();
  });
});
