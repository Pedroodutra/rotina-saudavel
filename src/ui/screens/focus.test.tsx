// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { IsoUtc, LocalTime, Weekday } from '../../domain/types';
import { totalXp } from '../../domain/xp';
import { FocusScreen } from './focus';

/*
 * Contrato de UI da Tela de Foco (T-111, H11):
 * - Região "Novo plano de foco" (criar) e "Editar plano" (editar), com os campos
 *   "Nome da atividade", "Duração-alvo (min)", grupo "Dias da semana" (checkboxes
 *   Seg … Dom) e "Meta semanal (min)" (opcional), e o botão "Salvar plano".
 * - Região "Planos de foco": por plano, botões "Iniciar <nome>", "Editar <nome>"
 *   e "Arquivar <nome>".
 * - Região "Cronômetro": nome da atividade, `role="timer"` com o tempo válido
 *   (mm:ss ou h:mm:ss) e os botões "Pausar", "Retomar" e "Encerrar".
 * - Sessão vencida: `role="dialog"` com nome "Sessão de foco em aberto", com os
 *   botões "Registrar até o horário-alvo", o campo "Horário de fim"
 *   (datetime-local, hora do aparelho) + "Registrar com o horário informado", e
 *   "Descartar sessão".
 * - Região "Histórico da semana": uma linha (listitem/row) por atividade com o
 *   total "N min" e a meta "de M min"; sessões da semana com o botão
 *   "Excluir sessão de <nome>", que abre `role="alertdialog"` "Excluir sessão"
 *   (avisa que o XP é estornado) com "Excluir" e "Cancelar".
 * - Erros com `role="alert"`.
 */

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho. Semana: seg 14 a dom 20.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const em = (hora: LocalTime): IsoUtc => localToUtc(HOJE, hora, FUSO).utc;
const AGORA = em('12:00');
const MIN = 60;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB e os intervalos continuam reais.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-foco-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

async function criarPlano(
  nome = 'Leitura',
  minutos = 25,
  metaMin?: number,
  dias: Weekday[] = [1, 3, 5],
): Promise<FocusPlan> {
  return data.focus.savePlan(
    {
      name: nome,
      targetDurationSeconds: minutos * MIN,
      weekdays: dias,
      ...(metaMin === undefined ? {} : { weeklyTargetSeconds: metaMin * MIN }),
    },
    em('08:00'),
  );
}

/** Inicia direto no repositório, no horário local de hoje. */
async function iniciarEm(plano: FocusPlan, hora: LocalTime): Promise<FocusSession> {
  return data.focus.start(plano.id, em(hora), FUSO);
}

/** Uma sessão concluída hoje, de `inicio` a `fim`. */
async function sessaoConcluida(plano: FocusPlan, inicio: LocalTime, fim: LocalTime): Promise<FocusSession> {
  const s = await iniciarEm(plano, inicio);
  return data.focus.finish(s.id, em(fim));
}

function avancar(segundos: number): void {
  vi.setSystemTime(new Date(Date.now() + segundos * 1000));
}

/** Muda o valor de um campo e dispara input + change (Preact pode ouvir qualquer um). */
function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

const DIAS: ReadonlyArray<{ rotulo: RegExp; valor: Weekday }> = [
  { rotulo: /^seg/i, valor: 1 },
  { rotulo: /^ter/i, valor: 2 },
  { rotulo: /^qua/i, valor: 3 },
  { rotulo: /^qui/i, valor: 4 },
  { rotulo: /^sex/i, valor: 5 },
  { rotulo: /^s[áa]b/i, valor: 6 },
  { rotulo: /^dom/i, valor: 0 },
];

/** Deixa marcados exatamente os dias pedidos (independe do padrão do formulário). */
function marcarDias(form: HTMLElement, dias: Weekday[]): void {
  const grupo = within(form).getByRole('group', { name: /dias da semana/i });
  for (const d of DIAS) {
    const caixa = within(grupo).getByRole('checkbox', { name: d.rotulo }) as HTMLInputElement;
    if (caixa.checked !== dias.includes(d.valor)) fireEvent.click(caixa);
  }
}

async function regiao(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name: nome });
}

/** Linha (listitem ou row) da região que contém o texto. */
function linhaDe(container: HTMLElement, texto: string): HTMLElement {
  const linhas = [...within(container).queryAllByRole('listitem'), ...within(container).queryAllByRole('row')];
  const achada = linhas.find((l) => l.textContent?.includes(texto));
  if (!achada) throw new Error(`linha com "${texto}" não encontrada`);
  return achada;
}

async function esperarUmPouco(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

async function xpTotal(): Promise<number> {
  return totalXp(await db.xpLedger.toArray());
}

const SEM_CULPA = /perdeu|perdido|falhou|falha\b|fracass|sequ[êe]ncia|streak|n[ãa]o desista|atrasad|culpa|vergonha|deveria/i;

describe('FocusScreen — planos (H11)', () => {
  it('cria um plano com nome, duração-alvo, dias da semana e meta semanal', async () => {
    render(<FocusScreen data={data} />);
    const form = await regiao(/novo plano de foco/i);

    preencher(within(form).getByLabelText(/nome da atividade/i), 'Estudo de inglês');
    preencher(within(form).getByLabelText(/duração-alvo/i), '30');
    marcarDias(form, [1, 3, 5]);
    preencher(within(form).getByLabelText(/meta semanal/i), '120');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    await waitFor(async () => {
      const [plano] = await data.focus.listPlans();
      expect(plano?.name).toBe('Estudo de inglês');
      expect(plano?.targetDurationSeconds).toBe(30 * MIN);
      expect([...(plano?.weekdays ?? [])].sort()).toEqual([1, 3, 5]);
      expect(plano?.weeklyTargetSeconds).toBe(120 * MIN);
    });
    const planos = await regiao(/planos de foco/i);
    expect(await within(planos).findByRole('button', { name: /iniciar estudo de inglês/i })).toBeTruthy();
  });

  it('meta semanal em branco cria o plano sem meta', async () => {
    render(<FocusScreen data={data} />);
    const form = await regiao(/novo plano de foco/i);

    preencher(within(form).getByLabelText(/nome da atividade/i), 'Meditação');
    preencher(within(form).getByLabelText(/duração-alvo/i), '10');
    marcarDias(form, [0, 6]);
    preencher(within(form).getByLabelText(/meta semanal/i), '');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    await waitFor(async () => {
      const [plano] = await data.focus.listPlans();
      expect(plano?.name).toBe('Meditação');
      expect([...(plano?.weekdays ?? [])].sort()).toEqual([0, 6]);
      expect(plano?.weeklyTargetSeconds).toBeUndefined();
    });
  });

  it('nome vazio mostra erro com role=alert e não grava', async () => {
    render(<FocusScreen data={data} />);
    const form = await regiao(/novo plano de foco/i);

    preencher(within(form).getByLabelText(/nome da atividade/i), '   ');
    preencher(within(form).getByLabelText(/duração-alvo/i), '25');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/nome/i);
    await esperarUmPouco();
    expect(await data.focus.listPlans()).toHaveLength(0);
  });

  it('duração-alvo zero mostra erro com role=alert e não grava', async () => {
    render(<FocusScreen data={data} />);
    const form = await regiao(/novo plano de foco/i);

    preencher(within(form).getByLabelText(/nome da atividade/i), 'Leitura');
    preencher(within(form).getByLabelText(/duração-alvo/i), '0');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/duração/i);
    await esperarUmPouco();
    expect(await data.focus.listPlans()).toHaveLength(0);
  });

  it('meta semanal negativa mostra erro com role=alert e não grava', async () => {
    render(<FocusScreen data={data} />);
    const form = await regiao(/novo plano de foco/i);

    preencher(within(form).getByLabelText(/nome da atividade/i), 'Leitura');
    preencher(within(form).getByLabelText(/duração-alvo/i), '25');
    preencher(within(form).getByLabelText(/meta semanal/i), '-30');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    const alerta = await within(form).findByRole('alert');
    expect(alerta.textContent).toMatch(/meta/i);
    await esperarUmPouco();
    expect(await data.focus.listPlans()).toHaveLength(0);
  });

  it('edita um plano (campos preenchidos, nova revisão) sem mudar o nome das sessões antigas', async () => {
    const plano = await criarPlano('Leitura', 25, 100);
    await sessaoConcluida(plano, '10:00', '10:20');
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);

    fireEvent.click(await within(planos).findByRole('button', { name: /editar leitura/i }));
    const form = await regiao(/editar plano/i);
    expect((within(form).getByLabelText(/nome da atividade/i) as HTMLInputElement).value).toBe('Leitura');
    expect((within(form).getByLabelText(/duração-alvo/i) as HTMLInputElement).value).toBe('25');
    expect((within(form).getByLabelText(/meta semanal/i) as HTMLInputElement).value).toBe('100');

    preencher(within(form).getByLabelText(/nome da atividade/i), 'Leitura técnica');
    preencher(within(form).getByLabelText(/duração-alvo/i), '40');
    marcarDias(form, [2, 4]);
    preencher(within(form).getByLabelText(/meta semanal/i), '');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    await waitFor(async () => {
      const [editado] = await data.focus.listPlans();
      expect(editado?.id).toBe(plano.id);
      expect(editado?.name).toBe('Leitura técnica');
      expect(editado?.targetDurationSeconds).toBe(40 * MIN);
      expect([...(editado?.weekdays ?? [])].sort()).toEqual([2, 4]);
      expect(editado?.weeklyTargetSeconds).toBeUndefined();
      expect(editado?.revision).toBe(2);
    });
    const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
    expect(sessao?.activityNameSnapshot).toBe('Leitura');
  });

  it('edição com nome vazio mostra erro com role=alert e não altera o plano', async () => {
    const plano = await criarPlano('Leitura', 25);
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);

    fireEvent.click(await within(planos).findByRole('button', { name: /editar leitura/i }));
    const form = await regiao(/editar plano/i);
    preencher(within(form).getByLabelText(/nome da atividade/i), '');
    fireEvent.click(within(form).getByRole('button', { name: /salvar plano/i }));

    expect((await within(form).findByRole('alert')).textContent).toMatch(/nome/i);
    await esperarUmPouco();
    const [atual] = await data.focus.listPlans();
    expect(atual?.name).toBe('Leitura');
    expect(atual?.revision).toBe(plano.revision);
  });

  it('arquiva um plano: some da lista e o histórico continua gravado', async () => {
    const plano = await criarPlano('Leitura', 25);
    await criarPlano('Violão', 20);
    await sessaoConcluida(plano, '10:00', '10:20');
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);

    fireEvent.click(await within(planos).findByRole('button', { name: /arquivar leitura/i }));

    await waitFor(() => expect(within(planos).queryByRole('button', { name: /iniciar leitura/i })).toBeNull());
    expect(within(planos).getByRole('button', { name: /iniciar violão/i })).toBeTruthy();
    const ativos = await data.focus.listPlans();
    expect(ativos.map((p) => p.name)).toEqual(['Violão']);
    const todos = await data.focus.listPlans(true);
    expect(todos.find((p) => p.id === plano.id)?.archivedAt).toBeDefined();
    expect(await data.focus.sessionsBetween(HOJE, HOJE)).toHaveLength(1);
  });
});

describe('FocusScreen — cronômetro (H11)', () => {
  it('inicia, pausa, retoma e encerra, gravando os instantes e o tempo válido', async () => {
    const plano = await criarPlano('Leitura', 60);
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);

    fireEvent.click(await within(planos).findByRole('button', { name: /iniciar leitura/i }));
    const crono = await regiao(/cronômetro/i);
    await waitFor(() => expect(crono.textContent).toMatch(/leitura/i));
    await waitFor(async () => {
      const aberta = await data.focus.getOpenSession();
      expect(aberta?.planId).toBe(plano.id);
      expect(aberta?.startedAtUtc).toBe(AGORA);
      expect(aberta?.status).toBe('active');
    });

    avancar(10 * MIN);
    fireEvent.click(within(crono).getByRole('button', { name: /^pausar/i }));
    await waitFor(async () => expect((await data.focus.getOpenSession())?.status).toBe('paused'));

    avancar(5 * MIN);
    fireEvent.click(await within(crono).findByRole('button', { name: /^retomar/i }));
    await waitFor(async () => expect((await data.focus.getOpenSession())?.status).toBe('active'));

    avancar(10 * MIN);
    fireEvent.click(await within(crono).findByRole('button', { name: /^encerrar/i }));

    await waitFor(async () => {
      expect(await data.focus.getOpenSession()).toBeUndefined();
      const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
      expect(sessao?.status).toBe('completed');
      expect(sessao?.endConfirmationSource).toBe('normal');
      expect(sessao?.pauses).toHaveLength(1);
      expect(sessao?.validSeconds).toBe(20 * MIN);
    });
  });

  it('mostra o tempo calculado a partir do início gravado', async () => {
    const plano = await criarPlano('Leitura', 60);
    await iniciarEm(plano, '11:50');
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);

    await waitFor(() => expect(within(crono).getByRole('timer').textContent).toMatch(/10:00/));
  });

  it('desconta as pausas gravadas e não avança enquanto pausado', async () => {
    const plano = await criarPlano('Leitura', 60);
    const s = await iniciarEm(plano, '11:30');
    await data.focus.pause(s.id, em('11:40'));
    await data.focus.resume(s.id, em('11:50'));
    await data.focus.pause(s.id, em('11:55'));
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);

    // 11:30–11:40 (10 min) + 11:50–11:55 (5 min) = 15 min; pausado desde 11:55.
    await waitFor(() => expect(within(crono).getByRole('timer').textContent).toMatch(/15:00/));
    expect(within(crono).getByRole('button', { name: /^retomar/i })).toBeTruthy();
    avancar(3 * MIN);
    await new Promise((r) => setTimeout(r, 1200));
    expect(within(crono).getByRole('timer').textContent).toMatch(/15:00/);
  });

  it('avança com o relógio enquanto a tela está aberta', async () => {
    const plano = await criarPlano('Leitura', 60);
    await iniciarEm(plano, '12:00');
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);
    await waitFor(() => expect(within(crono).getByRole('timer').textContent).toMatch(/00:00/));

    avancar(MIN + 5);
    await waitFor(() => expect(within(crono).getByRole('timer').textContent).toMatch(/01:05/), { timeout: 3000 });
  });

  it('sobrevive a desmontar e montar de novo (o tempo vem dos instantes gravados)', async () => {
    const plano = await criarPlano('Leitura', 60);
    render(<FocusScreen data={data} />);
    fireEvent.click(await within(await regiao(/planos de foco/i)).findByRole('button', { name: /iniciar leitura/i }));
    await waitFor(async () => expect((await data.focus.getOpenSession())?.planId).toBe(plano.id));

    cleanup();
    avancar(12 * MIN);
    render(<FocusScreen data={data} />);

    const crono = await regiao(/cronômetro/i);
    await waitFor(() => expect(crono.textContent).toMatch(/leitura/i));
    await waitFor(() => expect(within(crono).getByRole('timer').textContent).toMatch(/12:00/));
  });

  it('só um cronômetro: com uma sessão aberta, iniciar outra atividade fica bloqueado', async () => {
    const leitura = await criarPlano('Leitura', 60);
    await criarPlano('Violão', 20);
    await iniciarEm(leitura, '11:50');
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);

    const iniciarViolao = (await within(planos).findByRole('button', { name: /iniciar violão/i })) as HTMLButtonElement;
    await waitFor(() => expect(iniciarViolao.disabled).toBe(true));
    fireEvent.click(iniciarViolao);
    await esperarUmPouco();
    expect((await data.focus.getOpenSession())?.planId).toBe(leitura.id);
    expect(await data.focus.sessionsBetween(HOJE, HOJE)).toHaveLength(1);
  });

  it('se outra aba abriu um cronômetro, iniciar mostra erro com role=alert', async () => {
    const leitura = await criarPlano('Leitura', 60);
    await criarPlano('Violão', 20);
    render(<FocusScreen data={data} />);
    const planos = await regiao(/planos de foco/i);
    const iniciarViolao = await within(planos).findByRole('button', { name: /iniciar violão/i });

    await iniciarEm(leitura, '12:00'); // gravado "por fora" da tela
    fireEvent.click(iniciarViolao);

    expect((await screen.findByRole('alert')).textContent).toMatch(/cronômetro/i);
    expect((await data.focus.getOpenSession())?.planId).toBe(leitura.id);
  });
});

describe('FocusScreen — sessão vencida (H11)', () => {
  /** Leitura de 25 min iniciada às 10:00; agora são 12:00 (alvo às 10:25). */
  async function vencida(): Promise<FocusSession> {
    const plano = await criarPlano('Leitura', 25);
    return iniciarEm(plano, '10:00');
  }

  async function dialogo(): Promise<HTMLElement> {
    return screen.findByRole('dialog', { name: /sessão de foco em aberto/i });
  }

  it('ao abrir com sessão vencida, mostra o diálogo com as 3 opções e não encerra sozinho', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();

    expect(within(d).getByRole('button', { name: /registrar até o horário-alvo/i })).toBeTruthy();
    expect(within(d).getByLabelText(/horário de fim/i)).toBeTruthy();
    expect(within(d).getByRole('button', { name: /registrar com o horário informado/i })).toBeTruthy();
    expect(within(d).getByRole('button', { name: /descartar sessão/i })).toBeTruthy();
    expect(d.textContent).toMatch(/leitura/i);
    await esperarUmPouco();
    expect((await data.focus.getOpenSession())?.status).toBe('active');
  });

  it('não mostra o diálogo para sessão dentro do alvo', async () => {
    const plano = await criarPlano('Leitura', 25);
    await iniciarEm(plano, '11:50');
    render(<FocusScreen data={data} />);
    await regiao(/cronômetro/i);
    await esperarUmPouco();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('não mostra o diálogo para sessão pausada, mesmo depois do alvo', async () => {
    const plano = await criarPlano('Leitura', 25);
    const s = await iniciarEm(plano, '10:00');
    await data.focus.pause(s.id, em('10:10'));
    render(<FocusScreen data={data} />);
    await regiao(/cronômetro/i);
    await esperarUmPouco();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"registrar até o horário-alvo" conclui no alvo e registra a escolha', async () => {
    const s = await vencida();
    render(<FocusScreen data={data} />);
    fireEvent.click(within(await dialogo()).getByRole('button', { name: /registrar até o horário-alvo/i }));

    await waitFor(async () => {
      const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
      expect(sessao?.id).toBe(s.id);
      expect(sessao?.status).toBe('completed');
      expect(sessao?.endedAtUtc).toBe(em('10:25'));
      expect(sessao?.endConfirmationSource).toBe('expired_target');
      expect(sessao?.validSeconds).toBe(25 * MIN);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('horário de fim informado entre o início e agora conclui nesse horário', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();

    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T11:00`);
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));

    await waitFor(async () => {
      const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
      expect(sessao?.status).toBe('completed');
      expect(sessao?.endedAtUtc).toBe(em('11:00'));
      expect(sessao?.endConfirmationSource).toBe('expired_manual');
      expect(sessao?.validSeconds).toBe(60 * MIN);
    });
  });

  it('horário de fim antes do início mostra erro com role=alert e mantém a sessão aberta', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();

    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T09:30`);
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));

    expect((await within(d).findByRole('alert')).textContent).toMatch(/início/i);
    await esperarUmPouco();
    expect((await data.focus.getOpenSession())?.status).toBe('active');
    expect(screen.getByRole('dialog', { name: /sessão de foco em aberto/i })).toBeTruthy();
  });

  it('horário de fim depois de agora mostra erro com role=alert e mantém a sessão aberta', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();

    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T12:30`);
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));

    expect((await within(d).findByRole('alert')).textContent).toMatch(/agora/i);
    await esperarUmPouco();
    expect((await data.focus.getOpenSession())?.status).toBe('active');
  });

  it('horário de fim vazio mostra erro com role=alert', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();

    preencher(within(d).getByLabelText(/horário de fim/i), '');
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));

    expect(await within(d).findByRole('alert')).toBeTruthy();
    await esperarUmPouco();
    expect((await data.focus.getOpenSession())?.status).toBe('active');
  });

  it('"descartar sessão" descarta sem XP e registra a escolha', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    fireEvent.click(within(await dialogo()).getByRole('button', { name: /descartar sessão/i }));

    await waitFor(async () => {
      const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
      expect(sessao?.status).toBe('discarded');
      expect(sessao?.endConfirmationSource).toBe('discarded');
    });
    expect(await xpTotal()).toBe(0);
    expect(await data.focus.getOpenSession()).toBeUndefined();
  });

  it('o diálogo não usa texto de culpa', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();
    expect(d.textContent).not.toMatch(SEM_CULPA);
  });
});

describe('FocusScreen — histórico semanal e exclusão (H11)', () => {
  it('mostra o total da semana por atividade comparado com a meta semanal', async () => {
    const leitura = await criarPlano('Leitura', 60, 120);
    const violao = await criarPlano('Violão', 30);
    await sessaoConcluida(leitura, '08:00', '08:30');
    await sessaoConcluida(leitura, '09:00', '09:15');
    await sessaoConcluida(violao, '10:00', '10:20');
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);

    await waitFor(() => {
      const linhaLeitura = linhaDe(hist, 'Leitura');
      expect(linhaLeitura.textContent).toMatch(/45 min/);
      expect(linhaLeitura.textContent).toMatch(/120 min/);
    });
    const linhaViolao = linhaDe(hist, 'Violão');
    expect(linhaViolao.textContent).toMatch(/20 min/);
  });

  it('não conta sessão de outra semana nem sessão descartada', async () => {
    const leitura = await criarPlano('Leitura', 60, 120);
    const antiga = await data.focus.start(leitura.id, localToUtc('2026-12-13', '10:00', FUSO).utc, FUSO);
    await data.focus.finish(antiga.id, localToUtc('2026-12-13', '10:40', FUSO).utc);
    const descartada = await iniciarEm(leitura, '09:00');
    await data.focus.discard(descartada.id, em('09:30'));
    await sessaoConcluida(leitura, '10:00', '10:10');
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);

    await waitFor(() => expect(linhaDe(hist, 'Leitura').textContent).toMatch(/\b10 min/));
    expect(linhaDe(hist, 'Leitura').textContent).not.toMatch(/\b(40|50) min/);
  });

  it('histórico abaixo da meta não usa texto de culpa', async () => {
    const leitura = await criarPlano('Leitura', 60, 300);
    await sessaoConcluida(leitura, '10:00', '10:05');
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);
    await waitFor(() => expect(linhaDe(hist, 'Leitura').textContent).toMatch(/300 min/));
    expect(document.body.textContent).not.toMatch(SEM_CULPA);
  });

  it('a sessão da semana mostra o nome gravado na época, mesmo depois de renomear o plano', async () => {
    const leitura = await criarPlano('Leitura', 60);
    await sessaoConcluida(leitura, '10:00', '10:30');
    await data.focus.savePlan(
      { id: leitura.id, name: 'Leitura técnica', targetDurationSeconds: 60 * MIN, weekdays: [1] },
      em('11:00'),
    );
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);

    const excluir = await within(hist).findByRole('button', { name: /excluir sessão de leitura/i });
    expect(excluir.getAttribute('aria-label') ?? excluir.textContent).not.toMatch(/técnica/i);
  });

  it('excluir sessão pede confirmação avisando que o XP é estornado e, ao confirmar, estorna', async () => {
    const leitura = await criarPlano('Leitura', 60);
    await sessaoConcluida(leitura, '10:00', '10:30');
    expect(await xpTotal()).toBe(6);
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);

    fireEvent.click(await within(hist).findByRole('button', { name: /excluir sessão de leitura/i }));
    const confirmacao = await screen.findByRole('alertdialog', { name: /excluir sessão/i });
    expect(confirmacao.textContent).toMatch(/XP/);
    expect(confirmacao.textContent).toMatch(/estorn/i);
    expect(confirmacao.textContent).not.toMatch(SEM_CULPA);
    // Nada muda antes de confirmar.
    expect(await data.focus.sessionsBetween(HOJE, HOJE)).toHaveLength(1);

    fireEvent.click(within(confirmacao).getByRole('button', { name: /^excluir/i }));

    await waitFor(async () => expect(await data.focus.sessionsBetween(HOJE, HOJE)).toHaveLength(0));
    expect(await xpTotal()).toBe(0);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('cancelar a exclusão mantém a sessão e o XP', async () => {
    const leitura = await criarPlano('Leitura', 60);
    await sessaoConcluida(leitura, '10:00', '10:30');
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);

    fireEvent.click(await within(hist).findByRole('button', { name: /excluir sessão de leitura/i }));
    const confirmacao = await screen.findByRole('alertdialog', { name: /excluir sessão/i });
    fireEvent.click(within(confirmacao).getByRole('button', { name: /cancelar/i }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await esperarUmPouco();
    expect(await data.focus.sessionsBetween(HOJE, HOJE)).toHaveLength(1);
    expect(await xpTotal()).toBe(6);
  });
});

describe('FocusScreen — texto sem culpa (H11)', () => {
  it('tela vazia convida a criar um plano sem cobrança', async () => {
    render(<FocusScreen data={data} />);
    await regiao(/novo plano de foco/i);
    expect(document.body.textContent).not.toMatch(SEM_CULPA);
  });

  it('com cronômetro aberto e histórico, nenhum texto de culpa', async () => {
    const leitura = await criarPlano('Leitura', 60, 120);
    await sessaoConcluida(leitura, '09:00', '09:10');
    await iniciarEm(leitura, '11:50');
    render(<FocusScreen data={data} />);
    await regiao(/cronômetro/i);
    await regiao(/histórico da semana/i);
    expect(document.body.textContent).not.toMatch(SEM_CULPA);
  });
});
