// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { PlanExercise, TrainingPlan, WorkoutSession } from '../../domain/training/types';
import type { ScreenProps } from '../tabs';
import { TrainingScreen } from './training';

/**
 * T-316 (H24): fim do treino na tela de Treino.
 * Contrato de UI assumido:
 * - A tela ganha a prop OPCIONAL `postWorkout` (D3-14: sem ela, a tela fica como antes;
 *   o teste antigo `training.review4.test.tsx` exige o foco em "Próxima sessão" depois de
 *   concluir sem faltantes). A casca (T-329) passa `postWorkout`. Como a prop ainda não
 *   existe no tipo, os testes montam as props com `as ScreenProps`.
 * - Com a prop, depois de CONFIRMAR a conclusão aparece a região "Fim do treino"
 *   (PostWorkout, não um diálogo), com o foco no título. Pular ou descartar o treino
 *   não mostra a região.
 * - Água: soma na água do dia (`waterLogs`, no instante do toque).
 * - Pesagem: `energy.addWeight(gramas, agora, fuso, condição)`; aparece só quando
 *   `shouldAskWeighIn` diz que sim (Balanço ligado; `weighInPrompt` do perfil: ausente =
 *   sempre, 'weekly' = última pesagem com 7 dias ou mais, 'off' = nunca).
 * - Respondidas (ou puladas) as perguntas, a região some e o foco vai para "Próxima sessão".
 * - Falha ao gravar a água ⇒ aviso (`alert`).
 */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '18:00', FUSO).utc;

const SUPINO = { id: 'cat-supino-reto-halteres', nome: 'Supino reto com halteres' };
const AGACHAMENTO = { id: 'cat-agachamento-goblet', nome: 'Agachamento segurando halter' };
const TERRA = { id: 'cat-levantamento-terra-romeno', nome: 'Terra romeno com barra' };
const FLEXAO = { id: 'cat-flexao-de-bracos', nome: 'Flexão de braços' };

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-treino-fim-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

function px(exerciseId: string): PlanExercise {
  return { exerciseId, plannedSets: 1, repMin: 10, repMax: 10, restSeconds: 90 };
}

function plano(aExercicios = [SUPINO]): TrainingPlan {
  return {
    id: 'plano-abc',
    name: 'ABC',
    revision: 1,
    days: [
      { id: 'dia-a', label: 'A', exercises: aExercicios.map((e) => px(e.id)) },
      { id: 'dia-b', label: 'B', exercises: [px(TERRA.id)] },
      { id: 'dia-c', label: 'C', exercises: [px(FLEXAO.id)] },
    ],
    allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
    isActive: true,
  };
}

async function preparar(p: TrainingPlan = plano()): Promise<void> {
  await data.training.ensureCatalog();
  await data.training.savePlan(p);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function sessaoAtual(): Promise<WorkoutSession | undefined> {
  return db.workoutSessions.where('status').equals('in_progress').first();
}

/** Props com a prop opcional nova (ainda fora do tipo `ScreenProps`). */
function props(comFim = true): ScreenProps {
  return (comFim ? { data, postWorkout: true } : { data }) as ScreenProps;
}

async function iniciar(comFim = true): Promise<void> {
  render(<TrainingScreen {...props(comFim)} />);
  const regiao = await screen.findByRole('region', { name: /próxima sessão/i });
  fireEvent.click(await within(regiao).findByRole('button', { name: /iniciar treino/i }));
  await waitFor(async () => expect(await sessaoAtual()).toBeDefined());
}

async function semGravacaoEmAndamento(): Promise<void> {
  await waitFor(() => {
    for (const b of screen.queryAllByRole('button', { name: /registrar série|concluir treino/i })) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
    }
  });
}

async function registrar(nome: string): Promise<void> {
  const g = await screen.findByRole('group', { name: nome });
  const antes = await db.setLogs.count();
  preencher(within(g).getByRole('spinbutton', { name: /carga/i }), '20');
  preencher(within(g).getByRole('spinbutton', { name: /repetições/i }), '10');
  await semGravacaoEmAndamento();
  fireEvent.click(within(g).getByRole('button', { name: /registrar série/i }));
  await waitFor(async () => expect(await db.setLogs.count()).toBe(antes + 1));
  await semGravacaoEmAndamento();
}

async function confirmar(botao: RegExp): Promise<void> {
  await semGravacaoEmAndamento();
  fireEvent.click(await screen.findByRole('button', { name: botao }));
  const dialogo = await screen.findByRole('dialog');
  fireEvent.click(within(dialogo).getByRole('button', { name: /confirmar/i }));
}

/** Inicia o A, faz o supino e conclui. */
async function treinoConcluido(comFim = true): Promise<void> {
  await iniciar(comFim);
  await registrar(SUPINO.nome);
  await confirmar(/concluir treino/i);
  await waitFor(async () => expect(await sessaoAtual()).toBeUndefined());
}

function fimDoTreino(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /fim do treino/i });
}

async function grupoAgua(): Promise<HTMLElement> {
  return within(await fimDoTreino()).findByRole('group', { name: /quanto de água você bebeu no treino/i });
}

async function grupoPeso(): Promise<HTMLElement> {
  return within(await fimDoTreino()).findByRole('group', { name: /você se pesou hoje/i });
}

async function pularAgua(): Promise<void> {
  fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^pular/i }));
}

async function aguaDoDia(): Promise<number> {
  return (await data.water.logsOn(HOJE, FUSO)).reduce((t, l) => t + l.amountMl, 0);
}

async function aguaAntes(ml: number): Promise<void> {
  await data.water.addLog({ amountMl: ml, occurredAtUtc: localToUtc(HOJE, '09:00', FUSO).utc, timeZoneId: FUSO, source: 'manual' });
}

/** Espera um pouco para ter certeza de que a região NÃO apareceu (as gravações são assíncronas). */
async function semFimDoTreino(): Promise<void> {
  await screen.findByRole('region', { name: /próxima sessão/i });
  await new Promise((r) => setTimeout(r, 150));
  expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull();
}

function tituloProxima(): HTMLElement {
  const h = document.getElementById('proxima-titulo');
  if (!h) throw new Error('sem #proxima-titulo');
  return h;
}

describe('H24: a região "Fim do treino"', () => {
  it('aparece depois de confirmar a conclusão', async () => {
    await preparar();
    await treinoConcluido();
    expect(await fimDoTreino()).toBeTruthy();
  });

  it('não é um diálogo (o diálogo de confirmação já fechou)', async () => {
    await preparar();
    await treinoConcluido();
    await fimDoTreino();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('o foco vai para o título "Fim do treino"', async () => {
    await preparar();
    await treinoConcluido();
    const titulo = within(await fimDoTreino()).getByRole('heading', { name: /fim do treino/i });
    await waitFor(() => expect(document.activeElement).toBe(titulo));
  });

  it('a fila já passou para o B enquanto a região está aberta', async () => {
    await preparar();
    await treinoConcluido();
    await fimDoTreino();
    expect((await db.trainingQueue.get('plano-abc'))?.nextDayIndex).toBe(1);
  });

  it('com exercícios faltando, aparece junto com "Você não fez"', async () => {
    await preparar(plano([SUPINO, AGACHAMENTO]));
    await treinoConcluido();
    expect(await screen.findByRole('region', { name: /^você não fez/i })).toBeTruthy();
    expect(await fimDoTreino()).toBeTruthy();
  });

  it('pular o treino não mostra a região', async () => {
    await preparar();
    render(<TrainingScreen {...props()} />);
    await confirmar(/pular treino/i);
    await waitFor(async () => expect((await db.trainingQueue.get('plano-abc'))?.nextDayIndex).toBe(1));
    await semFimDoTreino();
  });

  it('descartar a sessão não mostra a região', async () => {
    await preparar();
    await iniciar();
    await confirmar(/descartar sessão/i);
    await waitFor(async () => expect(await sessaoAtual()).toBeUndefined());
    await semFimDoTreino();
  });

  it('sem a prop postWorkout, a tela fica como antes (sem a região)', async () => {
    await preparar();
    await treinoConcluido(false);
    await semFimDoTreino();
  });
});

describe('H24: água no treino', () => {
  it('aceite H24: água do dia 1.000 ml + "500 ml" ⇒ 1.500 ml', async () => {
    await preparar();
    await aguaAntes(1000);
    await treinoConcluido();
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^500 ml$/i }));
    await waitFor(async () => expect(await aguaDoDia()).toBe(1500));
  });

  it('"1 L" soma 1.000 ml', async () => {
    await preparar();
    await treinoConcluido();
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^1 L$/i }));
    await waitFor(async () => expect(await aguaDoDia()).toBe(1000));
  });

  it('campo livre: 330 ml somados à água do dia', async () => {
    await preparar();
    await aguaAntes(1000);
    await treinoConcluido();
    const g = await grupoAgua();
    preencher(within(g).getByLabelText(/outra quantidade/i), '330');
    fireEvent.click(within(g).getByRole('button', { name: /^somar/i }));
    await waitFor(async () => expect(await aguaDoDia()).toBe(1330));
  });

  it('o registro fica no instante do toque', async () => {
    await preparar();
    await treinoConcluido();
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^250 ml$/i }));
    await waitFor(async () => expect(await db.waterLogs.count()).toBe(1));
    const [log] = await db.waterLogs.toArray();
    expect(log).toMatchObject({ amountMl: 250, occurredAtUtc: new Date(AGORA).toISOString(), timeZoneId: FUSO });
  });

  it('"Pular" não grava água', async () => {
    await preparar();
    await aguaAntes(1000);
    await treinoConcluido();
    await pularAgua();
    await waitFor(() => expect(screen.queryByRole('group', { name: /quanto de água/i })).toBeNull());
    expect(await aguaDoDia()).toBe(1000);
  });

  it('falha ao gravar a água ⇒ aviso', async () => {
    await preparar();
    await treinoConcluido();
    vi.spyOn(data.water, 'addLog').mockRejectedValue(new Error('disco cheio'));
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^500 ml$/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('H24: "Você se pesou hoje?"', () => {
  it('aceite H24: 78,4 kg "depois do treino" entra no histórico de peso com a condição', async () => {
    await data.energy.enable(AGORA);
    await preparar();
    await treinoConcluido();
    await pularAgua();
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), '78,4');
    fireEvent.click(within(g).getByRole('radio', { name: /^depois do treino$/i }));
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    await waitFor(async () => {
      expect(await data.energy.listWeights()).toEqual([
        expect.objectContaining({ weightGrams: 78_400, condition: 'post_workout', localDate: HOJE }),
      ]);
    });
  });

  it('"Pular" na pesagem não grava peso', async () => {
    await data.energy.enable(AGORA);
    await preparar();
    await treinoConcluido();
    await pularAgua();
    fireEvent.click(within(await grupoPeso()).getByRole('button', { name: /^pular/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull());
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('com o Balanço desligado, a pergunta de pesagem não aparece', async () => {
    await preparar();
    await treinoConcluido();
    expect(await grupoAgua()).toBeTruthy();
    expect(screen.queryByRole('group', { name: /você se pesou hoje/i })).toBeNull();
    await pularAgua();
    await waitFor(() => expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull());
  });

  it('com a pergunta desligada em Ajustes ("off"), não aparece', async () => {
    await data.energy.enable(AGORA);
    await db.profile.update('singleton', { weighInPrompt: 'off' });
    await preparar();
    await treinoConcluido();
    await pularAgua();
    await waitFor(() => expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull());
    expect(screen.queryByRole('group', { name: /você se pesou hoje/i })).toBeNull();
  });

  it('"uma vez por semana" com pesagem há 3 dias ⇒ não pergunta', async () => {
    await data.energy.enable(AGORA);
    await db.profile.update('singleton', { weighInPrompt: 'weekly' });
    await data.energy.addWeight(79_000, localToUtc('2026-12-13', '08:00', FUSO).utc, FUSO, 'fasting');
    await preparar();
    await treinoConcluido();
    await pularAgua();
    await waitFor(() => expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull());
    expect(screen.queryByRole('group', { name: /você se pesou hoje/i })).toBeNull();
  });

  it('"uma vez por semana" com pesagem há 8 dias ⇒ pergunta', async () => {
    await data.energy.enable(AGORA);
    await db.profile.update('singleton', { weighInPrompt: 'weekly' });
    await data.energy.addWeight(79_000, localToUtc('2026-12-08', '08:00', FUSO).utc, FUSO, 'fasting');
    await preparar();
    await treinoConcluido();
    await pularAgua();
    expect(await grupoPeso()).toBeTruthy();
  });
});

describe('H24: depois de responder', () => {
  it('a região some e o foco vai para "Próxima sessão"', async () => {
    await preparar();
    await treinoConcluido();
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^500 ml$/i }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /fim do treino/i })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(tituloProxima()));
  });
});
