// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { PlanExercise, TrainingPlan, WorkoutSession } from '../../domain/training/types';
import { TrainingScreen } from './training';

/**
 * T-314 (H20): execução do treino na academia, pela tela.
 * Contrato de UI assumido (além do que os testes antigos de `training.test.tsx` fixam):
 * - "Iniciar treino <rótulo do dia>" ("Iniciar treino A") na próxima sessão.
 * - Cada exercício do dia é um grupo (fieldset/legend com o nome), em qualquer ordem.
 *   Um exercício com todas as séries de trabalho planejadas mostra "Feito".
 * - Sem histórico, a série vem preenchida com o planejado (3 × 10 ⇒ repetições "10").
 * - Descanso: o cronômetro (`timer` "Descanso") tem "Pausar", "Retomar", "+30 s" e
 *   "Reiniciar". Na 1ª série da sessão aparece o campo "Quanto tempo descansar?" (em
 *   segundos, já com o planejado) sem bloquear: o descanso já está correndo. Mudar o
 *   valor e tocar "Reiniciar" recomeça a contagem com o valor novo, que vira o padrão
 *   da sessão (`sessionRestSeconds`). Valor que não é inteiro > 0 ⇒ aviso, nada muda.
 * - "Registrar série" encerra o descanso anterior (`finishRest`) ANTES de abrir o novo
 *   (`startRestAfterSet`), para o descanso real ir para a série que o originou.
 *   Concluir o treino também encerra o descanso em andamento.
 * - Depois de confirmar a conclusão com exercícios sem nenhuma série de trabalho, a
 *   região "Você não fez: …" (CarryoverPanel) mostra os destinos deste ciclo; "Salvar"
 *   grava os extras e a região some. Sem faltantes, a região não aparece.
 * - Extras do ciclo aparecem no treino de destino com o selo "extra deste ciclo".
 * Fora daqui: "Deixar para depois" da refeição durante o treino fica com o T-321
 * (MealAdjust), como o plano define.
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '18:00', FUSO).utc;
const TODOS_OS_DIAS: TrainingPlan['allowedWeekdays'] = [0, 1, 2, 3, 4, 5, 6];

const SUPINO = { id: 'cat-supino-reto-halteres', nome: 'Supino reto com halteres' };
const AGACHAMENTO = { id: 'cat-agachamento-goblet', nome: 'Agachamento segurando halter' };
const REMADA = { id: 'cat-remada-unilateral', nome: 'Remada unilateral com halter' };
const DESENVOLVIMENTO = { id: 'cat-desenvolvimento-halteres', nome: 'Desenvolvimento sentado com halteres' };
const ROSCA = { id: 'cat-rosca-direta', nome: 'Rosca direta com halteres' };
const TERRA = { id: 'cat-levantamento-terra-romeno', nome: 'Terra romeno com barra' };
const FLEXAO = { id: 'cat-flexao-de-bracos', nome: 'Flexão de braços' };

let db: RotinaDB;
let data: DataLayer;

beforeEach(() => {
  // Só o relógio (Date) é falso: o IndexedDB e o setInterval continuam de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-treino-academia-${crypto.randomUUID()}`);
  data = createDataLayer(db);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

function px(exerciseId: string, extra: Partial<PlanExercise> = {}): PlanExercise {
  return { exerciseId, plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90, ...extra };
}

/** ABC: A com 5 exercícios, B e C com um cada (C pode receber exercícios extras do plano). */
function planoABC(cExtra: PlanExercise[] = [], aSeries = 3): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    days: [
      {
        id: 'dia-a',
        label: 'A',
        exercises: [SUPINO, AGACHAMENTO, REMADA, DESENVOLVIMENTO, ROSCA].map((e) => px(e.id, { plannedSets: aSeries })),
      },
      { id: 'dia-b', label: 'B', exercises: [px(TERRA.id)] },
      { id: 'dia-c', label: 'C', exercises: [px(FLEXAO.id), ...cExtra] },
    ],
    allowedWeekdays: TODOS_OS_DIAS,
    isActive: true,
  };
}

async function prepararPlano(plano: TrainingPlan = planoABC()): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(plano);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function escolher(select: HTMLElement, texto: string): void {
  const opcao = Array.from((select as HTMLSelectElement).options).find((o) => o.textContent?.includes(texto));
  if (!opcao) throw new Error(`opção "${texto}" não encontrada`);
  preencher(select, opcao.value);
}

function avancar(segundos: number): void {
  vi.setSystemTime(new Date(Date.now() + segundos * 1000));
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function proximaSessao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /próxima sessão/i });
}

/**
 * Inicia a sessão da vez e confere que é a do rótulo esperado. O nome exato do botão
 * ("Iniciar treino A") é testado à parte; aqui basta /iniciar treino/ (o mesmo dos
 * testes antigos), para cada teste falhar pelo próprio motivo.
 */
async function iniciar(rotulo: string): Promise<void> {
  render(<TrainingScreen data={data} />);
  const regiao = await proximaSessao();
  fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
  await waitFor(async () => expect((await sessaoAtual())?.dayLabelSnapshot).toBe(rotulo));
  await waitFor(async () => expect(await sessaoAtual()).toBeDefined());
}

async function sessaoAtual(): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.where('status').equals('in_progress').first();
}

function grupo(nome: string): Promise<HTMLElement> {
  return screen.findByRole('group', { name: nome });
}

/** Registra uma série de trabalho e espera ela chegar ao banco. */
async function registrar(nome: string, kg = '20', reps = '10'): Promise<void> {
  const g = await grupo(nome);
  const antes = await db.setLogs.count();
  preencher(within(g).getByRole('spinbutton', { name: /carga/i }), kg);
  preencher(within(g).getByRole('spinbutton', { name: /repetições/i }), reps);
  await semGravacaoEmAndamento();
  fireEvent.click(within(g).getByRole('button', { name: /registrar série/i }));
  await waitFor(async () => expect(await db.setLogs.count()).toBe(antes + 1));
  await semGravacaoEmAndamento();
}

/** Espera a tela terminar a gravação anterior (os botões ficam desabilitados enquanto isso). */
async function semGravacaoEmAndamento(): Promise<void> {
  await waitFor(() => {
    for (const b of screen.queryAllByRole('button', { name: /registrar série|concluir treino/i })) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
    }
  });
}

async function relogio() {
  const s = await sessaoAtual();
  if (!s) throw new Error('sem sessão em andamento');
  return data.training.getRunningRestClock(s.id);
}

async function timerMostra(texto: string): Promise<void> {
  await waitFor(() => expect(screen.getByRole('timer', { name: /descanso/i }).textContent).toContain(texto), { timeout: 3_000 });
}

function botaoDoDescanso(nome: RegExp): HTMLElement {
  return screen.getByRole('button', { name: nome });
}

async function concluir(): Promise<void> {
  await semGravacaoEmAndamento();
  fireEvent.click(await screen.findByRole('button', { name: /concluir treino/i }));
  const dialogo = await screen.findByRole('dialog');
  fireEvent.click(within(dialogo).getByRole('button', { name: /confirmar/i }));
  await waitFor(async () => expect(await sessaoAtual()).toBeUndefined());
}

function regiaoFaltantes(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^você não fez/i });
}

/** Fecha pelo repositório a ocorrência da vez (com séries opcionais) e devolve a sessão. */
async function fecharPeloRepo(series: string[] = []): Promise<string> {
  const occ = await data.training.nextOccurrence(HOJE);
  if (!occ) throw new Error('sem ocorrência');
  const sessao = await data.training.startSession(occ, AGORA);
  for (const [i, exerciseId] of series.entries()) {
    await data.training.addSet({
      sessionId: sessao.id,
      exerciseId,
      exerciseNameSnapshot: exerciseId,
      trackingModeSnapshot: 'weight_reps',
      setIndex: i + 1,
      loadGrams: 20_000,
      reps: 10,
      isWarmup: false,
      loggedAtUtc: AGORA,
    });
  }
  await data.training.closeOccurrence(occ.occurrenceKey, 'completed', AGORA);
  return sessao.id;
}

/** Aceite H20, parte de dados: A com 5, faz 3, passa os outros 2 para o C. */
async function aceiteExtrasNoC(): Promise<void> {
  await prepararPlano(planoABC([], 1));
  const sessaoA = await fecharPeloRepo([SUPINO.id, AGACHAMENTO.id, REMADA.id]);
  await data.training.saveCarryovers(
    sessaoA,
    [
      { exercise: px(DESENVOLVIMENTO.id), toDayId: 'dia-c' },
      { exercise: px(ROSCA.id), toDayId: 'dia-c' },
    ],
    AGORA,
  );
}

describe('H20: iniciar e registrar em qualquer ordem', () => {
  it('a próxima sessão oferece "Iniciar treino A"', async () => {
    await prepararPlano();
    render(<TrainingScreen data={data} />);
    expect(await within(await proximaSessao()).findByRole('button', { name: /^iniciar treino A$/i })).toBeTruthy();
  });

  it('sem histórico, a série vem preenchida com o planejado (3 × 10 ⇒ 10 repetições)', async () => {
    await prepararPlano();
    await iniciar('A');
    const g = await grupo(SUPINO.nome);
    expect((within(g).getByRole('spinbutton', { name: /repetições/i }) as HTMLInputElement).value).toBe('10');
  });

  it('começar por qualquer exercício: todas as séries da remada (3º da lista) ⇒ remada "Feito"', async () => {
    await prepararPlano(planoABC([], 1));
    await iniciar('A');
    await registrar(REMADA.nome);
    await waitFor(async () => expect((await grupo(REMADA.nome)).textContent).toMatch(/\bfeito\b/i));
  });

  it('os que faltam continuam na lista, sem "Feito"', async () => {
    await prepararPlano(planoABC([], 1));
    await iniciar('A');
    await registrar(REMADA.nome);
    await waitFor(async () => expect((await grupo(REMADA.nome)).textContent).toMatch(/\bfeito\b/i));
    expect((await grupo(SUPINO.nome)).textContent).not.toMatch(/\bfeito\b/i);
  });
});

describe('H20: "Registrar série" e o descanso', () => {
  it('na 2ª série, encerra o descanso anterior antes de abrir o novo', async () => {
    await prepararPlano();
    const finish = vi.spyOn(data.training, 'finishRest');
    const start = vi.spyOn(data.training, 'startRestAfterSet');
    await iniciar('A');
    await registrar(SUPINO.nome);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    avancar(100);
    await registrar(SUPINO.nome);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    const ultimoFinish = finish.mock.invocationCallOrder.at(-1) ?? Infinity;
    const ultimoStart = start.mock.invocationCallOrder.at(-1) ?? -Infinity;
    expect(ultimoFinish).toBeLessThan(ultimoStart);
  });

  it('na 1ª série, abre o descanso ligado à série, com o planejado, e o marca como padrão da sessão', async () => {
    await prepararPlano();
    const start = vi.spyOn(data.training, 'startRestAfterSet');
    await iniciar('A');
    await registrar(SUPINO.nome);
    const [serie] = await db.setLogs.toArray();
    const sessao = await sessaoAtual();
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(sessao?.id, serie?.id, expect.objectContaining({ plannedSeconds: 90 }), true),
    );
  });

  it('o descanso real vai para a série que o originou (100 s)', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await screen.findByRole('timer', { name: /descanso/i });
    avancar(100);
    await registrar(SUPINO.nome);
    await waitFor(async () => {
      const [primeira] = await db.setLogs.toCollection().sortBy('setIndex');
      expect(primeira).toMatchObject({ restPlannedSeconds: 90, restActualSeconds: 100, restAddedSeconds: 0 });
    });
  });

  it('concluir o treino encerra o descanso da última série', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await screen.findByRole('timer', { name: /descanso/i });
    avancar(60);
    await concluir();
    await waitFor(async () => expect((await db.setLogs.toArray())[0]?.restActualSeconds).toBe(60));
  });
});

describe('H20: "Quanto tempo descansar?" na 1ª série', () => {
  it('aparece depois da 1ª série, já com o planejado (90 s)', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    expect(((await screen.findByLabelText(/quanto tempo descansar/i)) as HTMLInputElement).value).toBe('90');
  });

  it('não bloqueia: o descanso já está correndo enquanto a pergunta aparece', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await screen.findByLabelText(/quanto tempo descansar/i);
    expect(await relogio()).toMatchObject({ plannedSeconds: 90 });
  });

  it('mudar para 120 e "Reiniciar" ⇒ o cronômetro mostra 02:00', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    preencher(await screen.findByLabelText(/quanto tempo descansar/i), '120');
    fireEvent.click(botaoDoDescanso(/reiniciar/i));
    await timerMostra('02:00');
  });

  it('o valor escolhido vira o padrão da sessão', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    preencher(await screen.findByLabelText(/quanto tempo descansar/i), '120');
    fireEvent.click(botaoDoDescanso(/reiniciar/i));
    await waitFor(async () => expect((await sessaoAtual())?.sessionRestSeconds).toBe(120));
  });

  it('a série seguinte já descansa o padrão da sessão (120 s)', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    preencher(await screen.findByLabelText(/quanto tempo descansar/i), '120');
    fireEvent.click(botaoDoDescanso(/reiniciar/i));
    await waitFor(async () => expect((await sessaoAtual())?.sessionRestSeconds).toBe(120));
    avancar(130);
    await registrar(SUPINO.nome);
    await waitFor(async () => expect(await relogio()).toMatchObject({ plannedSeconds: 120 }));
  });

  it.each(['0', '-30', '45,5', ''])('valor "%s" ⇒ aviso e o descanso continua com 90 s', async (valor) => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    preencher(await screen.findByLabelText(/quanto tempo descansar/i), valor);
    fireEvent.click(botaoDoDescanso(/reiniciar/i));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await relogio()).toMatchObject({ plannedSeconds: 90 });
  });
});

describe('H20: pausar, retomar, "+30 s" e reiniciar', () => {
  it('pausar grava a pausa no relógio', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    fireEvent.click(botaoDoDescanso(/^pausar/i));
    await waitFor(async () => expect((await relogio())?.pauses).toEqual([expect.objectContaining({ startedAtUtc: expect.any(String) })]));
  });

  it('pausado, o tempo não corre', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    fireEvent.click(botaoDoDescanso(/^pausar/i));
    await waitFor(async () => expect((await relogio())?.pauses).toHaveLength(1));
    avancar(30);
    await dormir(1_300);
    expect(screen.getByRole('timer', { name: /descanso/i }).textContent).toContain('01:30');
  });

  it('retomar volta a contar de onde parou', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    fireEvent.click(botaoDoDescanso(/^pausar/i));
    await waitFor(async () => expect((await relogio())?.pauses).toHaveLength(1));
    avancar(30);
    fireEvent.click(await screen.findByRole('button', { name: /^retomar/i }));
    await waitFor(async () => expect((await relogio())?.pauses[0]?.endedAtUtc).toBeDefined());
    avancar(30);
    await timerMostra('01:00');
  });

  it('aceite H20: com descanso de 1:30, "+30 s" faz o cronômetro mostrar 02:00', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    fireEvent.click(botaoDoDescanso(/\+\s*30\s*s/i));
    await timerMostra('02:00');
  });

  it('aceite H20: depois do "+30 s", o registro da série guarda 120 s de descanso', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    fireEvent.click(botaoDoDescanso(/\+\s*30\s*s/i));
    await waitFor(async () => expect((await relogio())?.addedSeconds).toBe(30));
    avancar(120);
    await registrar(SUPINO.nome);
    await waitFor(async () => {
      const [primeira] = await db.setLogs.toCollection().sortBy('setIndex');
      expect(primeira).toMatchObject({ restPlannedSeconds: 90, restAddedSeconds: 30, restActualSeconds: 120 });
    });
  });

  it('"Reiniciar" com o mesmo valor recomeça a contagem (01:00 ⇒ 01:30)', async () => {
    await prepararPlano();
    await iniciar('A');
    await registrar(SUPINO.nome);
    await timerMostra('01:30');
    avancar(30);
    await timerMostra('01:00');
    fireEvent.click(botaoDoDescanso(/reiniciar/i));
    await timerMostra('01:30');
  });
});

describe('H20: exercícios que ficaram faltando', () => {
  async function fazerTresDeCinco(): Promise<void> {
    await iniciar('A');
    await registrar(SUPINO.nome);
    await registrar(AGACHAMENTO.nome);
    await registrar(REMADA.nome);
    await concluir();
  }

  it('depois de concluir, aparece "Você não fez" com os 2 faltantes', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    expect(regiao.textContent).toContain(DESENVOLVIMENTO.nome);
    expect(regiao.textContent).toContain(ROSCA.nome);
    expect(regiao.textContent).not.toContain(SUPINO.nome);
  });

  it('a pergunta é uma região, não um diálogo, e a fila já passou para o B', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    await regiaoFaltantes();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await db.trainingQueue.get('plano-abc'))?.nextDayIndex).toBe(1);
  });

  it('os destinos são B e C (nunca o próprio A)', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    const opcoes = Array.from((within(regiao).getByRole('combobox', { name: new RegExp(ROSCA.nome, 'i') }) as HTMLSelectElement).options).map(
      (o) => o.textContent?.trim(),
    );
    expect(opcoes).toEqual(['Não passar', 'B', 'C']);
  });

  it('nunca oferece um treino que já tem o exercício (C já tem a rosca)', async () => {
    await prepararPlano(planoABC([px(ROSCA.id)], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    const opcoes = Array.from((within(regiao).getByRole('combobox', { name: new RegExp(ROSCA.nome, 'i') }) as HTMLSelectElement).options).map(
      (o) => o.textContent?.trim(),
    );
    expect(opcoes).toEqual(['Não passar', 'B']);
  });

  it('aceite H20: passar os 2 para o C grava os extras deste ciclo', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    escolher(within(regiao).getByRole('combobox', { name: new RegExp(DESENVOLVIMENTO.nome, 'i') }), 'C');
    escolher(within(regiao).getByRole('combobox', { name: new RegExp(ROSCA.nome, 'i') }), 'C');
    fireEvent.click(within(regiao).getByRole('button', { name: /salvar/i }));
    await waitFor(async () => {
      const extras = await db.trainingCarryovers.toArray();
      expect(extras.map((c) => [c.exerciseId, c.toDayId]).sort()).toEqual([
        [DESENVOLVIMENTO.id, 'dia-c'],
        [ROSCA.id, 'dia-c'],
      ]);
    });
  });

  it('depois de salvar, a região some', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    fireEvent.click(within(regiao).getByRole('button', { name: /salvar/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull());
  });

  it('"Não passar" em todos não grava nenhum extra', async () => {
    await prepararPlano(planoABC([], 1));
    await fazerTresDeCinco();
    const regiao = await regiaoFaltantes();
    fireEvent.click(within(regiao).getByRole('button', { name: /salvar/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull());
    expect(await db.trainingCarryovers.count()).toBe(0);
  });

  it('sem faltantes, a região não aparece', async () => {
    await prepararPlano({ ...planoABC(), days: planoABC().days.map((d) => (d.id === 'dia-a' ? { ...d, exercises: [px(SUPINO.id, { plannedSets: 1 })] } : d)) });
    await iniciar('A');
    await registrar(SUPINO.nome);
    await concluir();
    await within(await proximaSessao()).findByRole('button', { name: /iniciar treino/i });
    expect(screen.queryByRole('region', { name: /^você não fez/i })).toBeNull();
  });
});

describe('H20: extras deste ciclo nos treinos seguintes (aceite)', () => {
  it('o C aparece com os 2 extras', async () => {
    await aceiteExtrasNoC();
    await fecharPeloRepo(); // B
    await iniciar('C');
    expect(await grupo(DESENVOLVIMENTO.nome)).toBeTruthy();
    expect(await grupo(ROSCA.nome)).toBeTruthy();
  });

  it('os extras do C levam o selo "extra deste ciclo"', async () => {
    await aceiteExtrasNoC();
    await fecharPeloRepo(); // B
    await iniciar('C');
    expect((await grupo(DESENVOLVIMENTO.nome)).textContent).toMatch(/extra deste ciclo/i);
    expect((await grupo(ROSCA.nome)).textContent).toMatch(/extra deste ciclo/i);
    expect((await grupo(FLEXAO.nome)).textContent).not.toMatch(/extra deste ciclo/i);
  });

  it('dá para registrar série num extra', async () => {
    await aceiteExtrasNoC();
    await fecharPeloRepo(); // B
    await iniciar('C');
    await registrar(ROSCA.nome);
    expect((await db.setLogs.where('exerciseId').equals(ROSCA.id).toArray()).length).toBeGreaterThanOrEqual(1);
  });

  it('aceite H20: o B aparece normal, o C com os 2 extras, e no próximo A eles não aparecem', async () => {
    await aceiteExtrasNoC();

    await iniciar('B');
    await grupo(TERRA.nome);
    expect(screen.queryByText(/extra deste ciclo/i)).toBeNull();
    cleanup();
    await fecharPeloRepo(); // B (a sessão iniciada pela tela é fechada aqui)

    await iniciar('C');
    expect((await grupo(DESENVOLVIMENTO.nome)).textContent).toMatch(/extra deste ciclo/i);
    expect((await grupo(ROSCA.nome)).textContent).toMatch(/extra deste ciclo/i);
    cleanup();
    await fecharPeloRepo(); // C, sem fazer os extras

    await iniciar('A');
    await grupo(SUPINO.nome);
    expect(screen.queryByText(/extra deste ciclo/i)).toBeNull();
    expect(await db.trainingCarryovers.count()).toBe(2);
  });

  it('os extras não passam para o C do ciclo seguinte', async () => {
    await aceiteExtrasNoC();
    await fecharPeloRepo(); // B
    render(<TrainingScreen data={data} />);
    const regiao = await proximaSessao();
    fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
    expect(await grupo(ROSCA.nome)).toBeTruthy(); // C deste ciclo: com o extra
    cleanup();
    await fecharPeloRepo(); // C
    await fecharPeloRepo(); // A do ciclo seguinte
    await fecharPeloRepo(); // B do ciclo seguinte

    await iniciar('C');
    await grupo(FLEXAO.nome);
    expect(screen.queryByRole('group', { name: ROSCA.nome })).toBeNull();
  });
});
