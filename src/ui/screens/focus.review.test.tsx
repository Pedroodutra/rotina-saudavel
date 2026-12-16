// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { FocusPlan, FocusSession } from '../../domain/focus';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { IsoUtc, LocalDate, LocalTime } from '../../domain/types';
import { FocusScreen } from './focus';

/* Revisão da T-111 (volta 2): correções da Tela de Foco e do diálogo de sessão vencida. */

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const emDia = (dia: LocalDate, hora: LocalTime, fuso = FUSO): IsoUtc => localToUtc(dia, hora, fuso).utc;
const em = (hora: LocalTime): IsoUtc => emDia(HOJE, hora);
const MIN = 60;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(em('12:00')));
  db = new RotinaDB(`teste-foco-rev-${crypto.randomUUID()}`);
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

async function criarPlano(nome = 'Leitura', minutos = 25, quando: IsoUtc = em('08:00')): Promise<FocusPlan> {
  return data.focus.savePlan({ name: nome, targetDurationSeconds: minutos * MIN, weekdays: [1, 2, 3, 4, 5, 6, 0] }, quando);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function regiao(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name: nome });
}

async function dialogo(): Promise<HTMLElement> {
  return screen.findByRole('dialog', { name: /sessão de foco em aberto/i });
}

/** Leitura de 25 min iniciada às 10:00; agora são 12:00 (vencida). */
async function vencida(): Promise<FocusSession> {
  return data.focus.start((await criarPlano()).id, em('10:00'), FUSO);
}

describe('Foco (revisão) — sessão que vence com a tela aberta', () => {
  it('troca Pausar/Encerrar por "Escolher como registrar", anuncia uma vez e não abre o diálogo', async () => {
    await data.focus.start((await criarPlano('Leitura', 25)).id, em('11:40'), FUSO); // alvo 12:05
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);
    await within(crono).findByRole('button', { name: /pausar/i });
    const pausar = within(crono).getByRole('button', { name: /pausar/i });
    pausar.focus();

    vi.setSystemTime(new Date(em('12:06')));

    const escolher = await within(crono).findByRole('button', { name: /escolher como registrar/i }, { timeout: 3000 });
    expect(within(crono).queryByRole('button', { name: /pausar/i })).toBeNull();
    expect(within(crono).queryByRole('button', { name: /encerrar/i })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      const avisos = screen.getAllByRole('status').filter((s) => /horário-alvo passou/i.test(s.textContent ?? ''));
      expect(avisos).toHaveLength(1);
      expect(avisos[0]?.textContent).toMatch(/O horário-alvo passou\. Escolha como registrar\./);
    });
    // Nada fica gravado sozinho.
    expect((await data.focus.getOpenSession())?.status).toBe('active');

    fireEvent.click(escolher);
    expect(await dialogo()).toBeTruthy();
  });
});

describe('Foco (revisão) — diálogo de recuperação', () => {
  it('mantém a armadilha de foco e o Esc mesmo quando o botão focado fica desabilitado', async () => {
    await vencida();
    let falhar: (e: Error) => void = () => undefined;
    vi.spyOn(data.focus, 'resolveExpired').mockImplementation(
      () => new Promise<FocusSession>((_, reject) => (falhar = reject)),
    );
    render(<FocusScreen data={data} />);
    const d = await dialogo();
    const primeiro = within(d).getByRole('button', { name: /registrar até o horário-alvo/i });
    await waitFor(() => expect(document.activeElement).toBe(primeiro));

    fireEvent.click(primeiro);
    await waitFor(() => expect((primeiro as HTMLButtonElement).disabled).toBe(true));
    // O navegador tira o foco do botão desabilitado: o teclado chega ao documento.
    primeiro.blur();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(d.contains(document.activeElement)).toBe(true);

    falhar(new Error('falhou'));
    await waitFor(() => expect((primeiro as HTMLButtonElement).disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(primeiro));

    primeiro.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('usa o fuso da sessão no diálogo e mostra o fuso quando difere do aparelho', async () => {
    const fuso = FUSO === 'America/New_York' ? 'Asia/Tokyo' : 'America/New_York';
    const inicio = emDia(HOJE, '10:00', fuso);
    vi.setSystemTime(new Date(Date.parse(inicio) + 2 * 3600 * 1000));
    await data.focus.start((await criarPlano('Leitura', 25, new Date(Date.parse(inicio) - 3600_000).toISOString())).id, inicio, fuso);
    render(<FocusScreen data={data} />);
    const d = await dialogo();
    expect(d.textContent).toMatch(/começou às 10:00/);
    expect(d.textContent).toMatch(/alvo às 10:25/);
    expect(d.textContent).toContain(fuso);
    expect((within(d).getByLabelText(/horário de fim/i) as HTMLInputElement).value).toBe(`${HOJE}T10:25`);
    const crono = await regiao(/cronômetro/i);
    expect(crono.textContent).toMatch(/Início às 10:00/);
    expect(crono.textContent).toContain(fuso);

    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T11:00`);
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));
    await waitFor(async () => {
      const sessoes = await data.focus.sessionsBetween('2026-12-01', '2026-12-31');
      expect(sessoes[0]?.endedAtUtc).toBe(emDia(HOJE, '11:00', fuso));
    });
  });

  it('aceita segundos no valor do campo de horário de fim', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    const d = await dialogo();
    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T11:00:00`);
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));
    await waitFor(async () => {
      const [sessao] = await data.focus.sessionsBetween(HOJE, HOJE);
      expect(sessao?.status).toBe('completed');
      expect(sessao?.endedAtUtc).toBe(em('11:00'));
    });
  });

  it('na hora repetida do fim do horário de verão, usa a 2ª ocorrência se a 1ª cai antes do início', async () => {
    const fuso = 'America/New_York'; // 01/11/2026: 01:00–01:59 acontece duas vezes
    const inicio = '2026-11-01T06:40:00.000Z'; // 01:40 EST (2ª ocorrência)
    vi.setSystemTime(new Date('2026-11-01T07:30:00.000Z')); // 02:30 EST
    await data.focus.start((await criarPlano('Leitura', 25, '2026-11-01T00:00:00.000Z')).id, inicio, fuso);
    render(<FocusScreen data={data} />);
    const d = await dialogo();
    preencher(within(d).getByLabelText(/horário de fim/i), '2026-11-01T01:50');
    fireEvent.click(within(d).getByRole('button', { name: /registrar com o horário informado/i }));
    await waitFor(async () => {
      const sessoes = await data.focus.sessionsBetween('2026-10-25', '2026-11-08');
      expect(sessoes[0]?.status).toBe('completed');
      expect(sessoes[0]?.endedAtUtc).toBe('2026-11-01T06:50:00.000Z');
    });
  });

  it('guarda o horário digitado ao fechar com Esc e reabrir', async () => {
    await vencida();
    render(<FocusScreen data={data} />);
    let d = await dialogo();
    preencher(within(d).getByLabelText(/horário de fim/i), `${HOJE}T11:15`);
    fireEvent.keyDown(within(d).getByLabelText(/horário de fim/i), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const crono = await regiao(/cronômetro/i);
    fireEvent.click(within(crono).getByRole('button', { name: /escolher como registrar/i }));
    d = await dialogo();
    expect((within(d).getByLabelText(/horário de fim/i) as HTMLInputElement).value).toBe(`${HOJE}T11:15`);
  });
});

describe('Foco (revisão) — cronômetro e mensagens', () => {
  it('role=timer não usa aria-label (o valor é lido) e tem rótulo visualmente oculto ao lado', async () => {
    await data.focus.start((await criarPlano()).id, em('11:50'), FUSO);
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);
    const timer = await within(crono).findByRole('timer');
    expect(timer.getAttribute('aria-label')).toBeNull();
    expect(timer.textContent).toMatch(/^10:00$/);
    const rotulo = [...crono.querySelectorAll('.visually-hidden')].find((e) => /tempo válido de leitura/i.test(e.textContent ?? ''));
    expect(rotulo).toBeTruthy();
  });

  it('se a ação gravou e só a releitura falhou, diz que salvou', async () => {
    await data.focus.start((await criarPlano()).id, em('11:50'), FUSO);
    const original = data.focus.pause.bind(data.focus);
    vi.spyOn(data.focus, 'pause').mockImplementation(async (...args: Parameters<typeof original>) => {
      const r = await original(...args);
      vi.spyOn(data.focus, 'listPlans').mockRejectedValue(new Error('leitura falhou'));
      return r;
    });
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);
    fireEvent.click(await within(crono).findByRole('button', { name: /pausar/i }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/Salvo, mas não foi possível atualizar a tela\./);
    expect(alerta.textContent).not.toMatch(/não foi possível pausar/i);
    expect((await data.focus.getOpenSession())?.status).toBe('paused');
  });

  it('depois de Pausar o foco vai para Retomar; depois de Retomar, para Pausar', async () => {
    await data.focus.start((await criarPlano()).id, em('11:50'), FUSO);
    render(<FocusScreen data={data} />);
    const crono = await regiao(/cronômetro/i);
    fireEvent.click(await within(crono).findByRole('button', { name: /pausar/i }));
    const retomar = await within(crono).findByRole('button', { name: /retomar/i });
    await waitFor(() => expect(document.activeElement).toBe(retomar));

    fireEvent.click(retomar);
    const pausar = await within(crono).findByRole('button', { name: /pausar/i });
    await waitFor(() => expect(document.activeElement).toBe(pausar));
  });

  it('depois de excluir uma sessão o foco vai para o título do histórico', async () => {
    const s = await data.focus.start((await criarPlano()).id, em('10:00'), FUSO);
    await data.focus.finish(s.id, em('10:20'));
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);
    fireEvent.click(await within(hist).findByRole('button', { name: /excluir sessão de leitura/i }));
    const confirmacao = await screen.findByRole('alertdialog', { name: /excluir sessão/i });
    fireEvent.click(within(confirmacao).getByRole('button', { name: /^excluir/i }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const titulo = within(hist).getByRole('heading', { name: /histórico da semana/i });
    await waitFor(() => expect(document.activeElement).toBe(titulo));
  });

  it('recalcula a semana do histórico quando o dia local vira com a tela aberta', async () => {
    const domingo = '2026-12-20';
    vi.setSystemTime(new Date(emDia(domingo, '12:00')));
    const plano = await criarPlano('Leitura', 60, emDia(domingo, '08:00'));
    const s = await data.focus.start(plano.id, emDia(domingo, '10:00'), FUSO);
    await data.focus.finish(s.id, emDia(domingo, '10:30'));
    render(<FocusScreen data={data} />);
    const hist = await regiao(/histórico da semana/i);
    await waitFor(() => expect(hist.textContent).toMatch(/30 min/));

    vi.setSystemTime(new Date(emDia('2026-12-21', '00:01')));
    // Semana nova: o total zera e a sessão de domingo sai da lista da semana.
    await waitFor(() => expect(hist.textContent).not.toMatch(/30 min/), { timeout: 3000 });
    expect(hist.textContent).toMatch(/Leitura\s*:?\s*0 min/);
    expect(within(hist).queryByRole('button', { name: /excluir sessão de leitura/i })).toBeNull();
  });
});

describe('Foco (revisão) — estilos', () => {
  it('focus.css não redefine .field__error (usa a regra compartilhada)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/screens/focus.css'), 'utf8');
    expect(css).not.toMatch(/\.field__error\s*\{/);
  });
});
