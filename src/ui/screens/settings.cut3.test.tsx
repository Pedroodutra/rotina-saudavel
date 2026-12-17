// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import Dexie from 'dexie';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { QueuedEvent } from '../../data/event-queue';
import { GENERIC_REMINDER_TEXT } from '../../domain/ics';
import { DEFAULT_MEAL_REMINDERS_MINUTES, type MealSchedule } from '../../domain/meal-schedule';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalTime } from '../../domain/types';
import type { ScreenProps } from '../tabs';
import { SettingsScreen } from './settings';

/**
 * T-328: Ajustes do corte 3 (H22, H23, H24; "Para as ondas 6–8").
 * Contrato de UI assumido (nenhuma prop nova):
 * - Pesagem (H24): grupo de opções "Pesagem no fim do treino" com "Sempre", "Uma vez por
 *   semana" e "Nunca" (radios). Sem preferência gravada, "Sempre" vem marcado. Escolher
 *   grava `profile.weighInPrompt` ('every_workout' | 'weekly' | 'off'). Falha ao gravar ⇒
 *   `alert` e a opção anterior volta.
 * - Dias seguidos (H23): caixa "Mostrar dias seguidos", desmarcada por padrão; marcar
 *   grava `profile.streakEnabled = true`.
 * - Privacidade da notificação (H22, D3-13): caixa "Esconder detalhes na tela bloqueada",
 *   marcada por padrão (sem `dayNotification` gravado). A explicação diz que a notificação
 *   mostra só "Rotina", sem quantidades, e o caminho no Android para mostrar notificações
 *   na tela bloqueada. Mudar grava `dayNotification.hideDetails` e mantém `enabled` e
 *   `amountsMl` (sem preferência: `enabled: false`, botões 250/500).
 * - `.ics` (H22): "Exportar para o Calendário" inclui cada horário de refeição num VEVENT
 *   com um VALARM por lembrete do horário (padrão 15/5/0 ⇒ -PT15M, -PT5M, PT0M). Só com
 *   refeições já há o que exportar. O título segue "Mostrar detalhes nos lembretes"
 *   (desligado ⇒ texto genérico). A impressão digital inclui os horários das refeições:
 *   mudar um horário depois de exportar mostra o aviso "…exporte de novo…". Com refeições
 *   cadastradas, um texto fixo lembra: "exporte de novo se mudar os horários".
 * - "Excluir tudo" com falha SÓ na fila de eventos do SW (a transação principal já
 *   apagou): aviso (`alert`) dizendo que os dados foram excluídos, sem "Nada foi
 *   alterado", e o botão "Tentar de novo". A página só recarrega quando a fila também foi
 *   limpa. Falha na transação principal continua com a mensagem antiga, sem "Tentar de novo".
 * Nomes evitados (testes antigos usam `getBy…`/`findByText`): nenhum checkbox com
 * "mostrar detalhes nos lembretes", nenhum texto fixo com "horários mudaram", nenhum
 * `alert` sem erro.
 */
type SettingsTestProps = ScreenProps & { reload?: () => void };
const Tela = SettingsScreen as ComponentType<SettingsTestProps>;

const HOJE = '2026-12-17';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '11:00', FUSO).utc;
const CONFIRMAR_EXCLUSAO = /sim, excluir/i;

let db: RotinaDB;
let data: DataLayer;
let downloads: Blob[];
let criarUrl: ReturnType<typeof vi.fn<(obj: Blob) => string>>;

beforeEach(async () => {
  db = new RotinaDB(`teste-ajustes-c3-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });

  downloads = [];
  criarUrl = vi.fn<(obj: Blob) => string>(() => 'blob:teste');
  Object.defineProperty(URL, 'createObjectURL', { value: criarUrl, configurable: true, writable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const arquivo = criarUrl.mock.calls.at(-1)?.[0];
    if (this.download && arquivo) downloads.push(arquivo);
  });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true, writable: true });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.delete();
  await data.eventQueue.delete();
});

async function perfil() {
  return data.profile.get();
}

async function horarioDeRefeicao(hhmm: LocalTime = '12:30', lembretes: number[] = [...DEFAULT_MEAL_REMINDERS_MINUTES], id?: string): Promise<MealSchedule> {
  return data.mealSchedule.save(
    {
      ...(id !== undefined ? { id } : {}),
      mealType: 'lunch',
      label: 'Almoço',
      plannedItems: [],
      remindersMinutesBefore: lembretes,
      rule: { type: 'daily', times: [hhmm] },
    },
    AGORA,
  );
}

async function exportarCalendario(): Promise<string> {
  const antes = downloads.length;
  fireEvent.click(await screen.findByRole('button', { name: /exportar para o calendário/i }));
  await waitFor(() => expect(downloads.length).toBe(antes + 1));
  const arquivo = downloads.at(-1);
  if (!arquivo) throw new Error('nenhum arquivo entregue');
  return arquivo.text();
}

/** Linhas de cada VEVENT (sem as dobras de 75 octetos). */
function eventos(ics: string): string[][] {
  const linhas = ics.replace(/\r\n[ \t]/g, '').split(/\r\n/);
  const out: string[][] = [];
  let atual: string[] | undefined;
  for (const l of linhas) {
    if (l === 'BEGIN:VEVENT') atual = [];
    else if (l === 'END:VEVENT' && atual) {
      out.push(atual);
      atual = undefined;
    } else atual?.push(l);
  }
  return out;
}

function gatilhos(evento: string[]): string[] {
  return evento.filter((l) => l.startsWith('TRIGGER:')).map((l) => l.slice('TRIGGER:'.length));
}

// ---------------------------------------------------------------------------
// H24 — pesagem no fim do treino
// ---------------------------------------------------------------------------

describe('Ajustes: pesagem no fim do treino (H24)', () => {
  function grupoPesagem(): Promise<HTMLElement> {
    return screen.findByRole('group', { name: /pesagem no fim do treino/i });
  }

  function opcao(g: HTMLElement, nome: RegExp): HTMLInputElement {
    return within(g).getByRole('radio', { name: nome }) as HTMLInputElement;
  }

  it('tem as opções "Sempre", "Uma vez por semana" e "Nunca"', async () => {
    render(<Tela data={data} />);
    const g = await grupoPesagem();
    expect(within(g).getAllByRole('radio').map((r) => (r.closest('label')?.textContent ?? '').trim())).toEqual([
      expect.stringMatching(/^sempre/i),
      expect.stringMatching(/^uma vez por semana/i),
      expect.stringMatching(/^nunca/i),
    ]);
  });

  it('sem preferência gravada, "Sempre" vem marcado', async () => {
    render(<Tela data={data} />);
    const g = await grupoPesagem();
    await waitFor(() => expect(opcao(g, /^sempre/i).checked).toBe(true));
  });

  it('mostra a preferência gravada ("weekly" ⇒ "Uma vez por semana")', async () => {
    await db.profile.update('singleton', { weighInPrompt: 'weekly' });
    render(<Tela data={data} />);
    const g = await grupoPesagem();
    await waitFor(() => expect(opcao(g, /^uma vez por semana/i).checked).toBe(true));
  });

  it.each([
    [/^uma vez por semana/i, 'weekly'],
    [/^nunca/i, 'off'],
  ] as const)('escolher %s grava weighInPrompt = "%s"', async (nome, valor) => {
    render(<Tela data={data} />);
    fireEvent.click(opcao(await grupoPesagem(), nome));
    await waitFor(async () => expect((await perfil())?.weighInPrompt).toBe(valor));
  });

  it('voltar para "Sempre" grava "every_workout"', async () => {
    await db.profile.update('singleton', { weighInPrompt: 'off' });
    render(<Tela data={data} />);
    const g = await grupoPesagem();
    await waitFor(() => expect(opcao(g, /^nunca/i).checked).toBe(true));
    fireEvent.click(opcao(g, /^sempre/i));
    await waitFor(async () => expect((await perfil())?.weighInPrompt).toBe('every_workout'));
  });

  it('falha ao gravar ⇒ aviso e a opção anterior volta', async () => {
    render(<Tela data={data} />);
    const g = await grupoPesagem();
    await waitFor(() => expect(opcao(g, /^sempre/i).checked).toBe(true));
    vi.spyOn(data.profile, 'update').mockRejectedValue(new Error('disco cheio'));
    fireEvent.click(opcao(g, /^nunca/i));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await waitFor(() => expect(opcao(g, /^sempre/i).checked).toBe(true));
    expect((await perfil())?.weighInPrompt).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// H23 — dias seguidos
// ---------------------------------------------------------------------------

describe('Ajustes: dias seguidos (H23)', () => {
  function caixa(): Promise<HTMLInputElement> {
    return screen.findByRole('checkbox', { name: /mostrar dias seguidos/i }) as Promise<HTMLInputElement>;
  }

  it('vem desligado por padrão', async () => {
    render(<Tela data={data} />);
    expect((await caixa()).checked).toBe(false);
  });

  it('ligar grava streakEnabled = true', async () => {
    render(<Tela data={data} />);
    fireEvent.click(await caixa());
    await waitFor(async () => expect((await perfil())?.streakEnabled).toBe(true));
  });

  it('desligar grava streakEnabled = false', async () => {
    await db.profile.update('singleton', { streakEnabled: true });
    render(<Tela data={data} />);
    const c = await caixa();
    await waitFor(() => expect(c.checked).toBe(true));
    fireEvent.click(c);
    await waitFor(async () => expect((await perfil())?.streakEnabled).toBe(false));
  });
});

// ---------------------------------------------------------------------------
// H22 — privacidade da notificação na tela bloqueada
// ---------------------------------------------------------------------------

describe('Ajustes: esconder detalhes na tela bloqueada (H22)', () => {
  function caixa(): Promise<HTMLInputElement> {
    return screen.findByRole('checkbox', { name: /esconder detalhes na tela bloqueada/i }) as Promise<HTMLInputElement>;
  }

  /** Texto da explicação ligada à caixa (aria-describedby) ou da seção que a contém. */
  async function explicacao(): Promise<string> {
    const c = await caixa();
    const ids = (c.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const descrita = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    return descrita.trim() !== '' ? descrita : (c.closest('section')?.textContent ?? '');
  }

  it('vem ligada por padrão', async () => {
    render(<Tela data={data} />);
    expect((await caixa()).checked).toBe(true);
  });

  it('a explicação diz que a notificação mostra só "Rotina", sem quantidades', async () => {
    render(<Tela data={data} />);
    const texto = await explicacao();
    expect(texto).toMatch(/rotina/i);
    expect(texto).toMatch(/quantidade/i);
  });

  it('a explicação mostra o caminho no Android para a tela bloqueada', async () => {
    render(<Tela data={data} />);
    const texto = await explicacao();
    expect(texto).toMatch(/android/i);
    expect(texto).toMatch(/tela bloqueada|tela de bloqueio/i);
  });

  it('desligar sem preferência anterior grava hideDetails false, notificação desligada e botões 250/500', async () => {
    render(<Tela data={data} />);
    fireEvent.click(await caixa());
    await waitFor(async () =>
      expect((await perfil())?.dayNotification).toEqual({ enabled: false, amountsMl: [250, 500], hideDetails: false }),
    );
  });

  it('mudar mantém a notificação ligada e os botões escolhidos', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [300, 750], hideDetails: true } });
    render(<Tela data={data} />);
    fireEvent.click(await caixa());
    await waitFor(async () =>
      expect((await perfil())?.dayNotification).toEqual({ enabled: true, amountsMl: [300, 750], hideDetails: false }),
    );
  });

  it('mostra a preferência gravada (hideDetails false ⇒ desmarcada)', async () => {
    await db.profile.update('singleton', { dayNotification: { enabled: true, amountsMl: [250, 500], hideDetails: false } });
    render(<Tela data={data} />);
    const c = await caixa();
    await waitFor(() => expect(c.checked).toBe(false));
  });

  it('não mexe em "Mostrar detalhes nos lembretes" (Calendário)', async () => {
    render(<Tela data={data} />);
    fireEvent.click(await caixa());
    await waitFor(async () => expect((await perfil())?.dayNotification?.hideDetails).toBe(false));
    expect((await perfil())?.showReminderDetails).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// H22 — .ics das refeições com 3 lembretes
// ---------------------------------------------------------------------------

describe('Ajustes: .ics das refeições (H22)', () => {
  it('só com um horário de refeição, já há o que exportar (um VEVENT)', async () => {
    await horarioDeRefeicao();
    render(<Tela data={data} />);
    const ics = await exportarCalendario();
    expect(eventos(ics)).toHaveLength(1);
  });

  it('o almoço sai com 3 lembretes: 15 min antes, 5 min antes e na hora', async () => {
    await horarioDeRefeicao('12:30');
    render(<Tela data={data} />);
    const [almoco] = eventos(await exportarCalendario());
    expect(gatilhos(almoco ?? []).sort()).toEqual(['-PT15M', '-PT5M', 'PT0M'].sort());
  });

  it('os lembretes seguem o que foi escolhido no horário (30, 10 e 0)', async () => {
    await horarioDeRefeicao('12:30', [30, 10, 0]);
    render(<Tela data={data} />);
    const [almoco] = eventos(await exportarCalendario());
    expect(gatilhos(almoco ?? []).sort()).toEqual(['-PT30M', '-PT10M', 'PT0M'].sort());
  });

  it('os lembretes são silenciosos (ACTION:DISPLAY)', async () => {
    await horarioDeRefeicao();
    render(<Tela data={data} />);
    const [almoco] = eventos(await exportarCalendario());
    const acoes = (almoco ?? []).filter((l) => l.startsWith('ACTION:'));
    expect(acoes).toHaveLength(3);
    expect(new Set(acoes)).toEqual(new Set(['ACTION:DISPLAY']));
  });

  it('o horário da refeição vai no DTSTART (12:30)', async () => {
    await horarioDeRefeicao('12:30');
    render(<Tela data={data} />);
    const [almoco] = eventos(await exportarCalendario());
    expect((almoco ?? []).find((l) => l.startsWith('DTSTART'))).toMatch(/T123000$/);
  });

  it('com detalhes desligados, o título é o texto genérico (sem "Almoço")', async () => {
    await horarioDeRefeicao();
    render(<Tela data={data} />);
    const ics = await exportarCalendario();
    expect(ics).toContain(GENERIC_REMINDER_TEXT);
    expect(ics).not.toMatch(/almoço/i);
  });

  it('com detalhes ligados, o título é o nome da refeição', async () => {
    await horarioDeRefeicao();
    await data.profile.update({ showReminderDetails: true });
    render(<Tela data={data} />);
    expect(await exportarCalendario()).toMatch(/SUMMARY:Almoço/);
  });

  it('horário arquivado não entra no .ics (só o remédio, com um lembrete)', async () => {
    const almoco = await horarioDeRefeicao();
    await data.mealSchedule.archive(almoco.id, AGORA);
    await data.medication.create({ name: 'Vitamina D', instructions: '' }, { type: 'daily', times: ['08:00'] }, HOJE);
    render(<Tela data={data} />);
    const ics = await exportarCalendario();
    expect(eventos(ics)).toHaveLength(1);
    expect(gatilhos(eventos(ics)[0] ?? [])).toHaveLength(1);
  });

  it('com refeições cadastradas, lembra: "exporte de novo se mudar os horários"', async () => {
    await horarioDeRefeicao();
    render(<Tela data={data} />);
    expect(await screen.findByText(/exporte de novo se (você )?mudar os horários/i)).toBeTruthy();
  });

  it('mudar o horário do almoço depois de exportar mostra o aviso "exporte de novo"', async () => {
    const almoco = await horarioDeRefeicao('12:30');
    render(<Tela data={data} />);
    await exportarCalendario();
    await waitFor(async () => expect((await perfil())?.lastIcsExportFingerprint).toBeDefined());
    cleanup();

    await horarioDeRefeicao('13:00', [...DEFAULT_MEAL_REMINDERS_MINUTES], almoco.id);
    render(<Tela data={data} />);
    expect(await screen.findByText(/horários mudaram.*exporte de novo/i)).toBeTruthy();
  });

  it('sem mudar nada depois de exportar, o aviso não aparece', async () => {
    await horarioDeRefeicao('12:30');
    render(<Tela data={data} />);
    await exportarCalendario();
    await waitFor(async () => expect((await perfil())?.lastIcsExportFingerprint).toBeDefined());
    cleanup();

    render(<Tela data={data} />);
    await screen.findByRole('button', { name: /exportar para o calendário/i });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/horários mudaram/i)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// "Excluir tudo" com falha só na fila de eventos
// ---------------------------------------------------------------------------

describe('Ajustes: "Excluir tudo" quando só a fila de eventos falha', () => {
  const EVENTO: QueuedEvent = { id: 'e1', type: 'water', amountMl: 250, occurredAtUtc: AGORA, timeZoneId: FUSO };

  async function excluirTudo(reload: () => void): Promise<HTMLElement> {
    render(<Tela data={data} reload={reload} />);
    fireEvent.click(await screen.findByRole('button', { name: /^excluir tudo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));
    return screen.findByRole('region', { name: /excluir dados/i });
  }

  async function filaFalhaUmaVez(): Promise<void> {
    await data.eventQueue.events.put(EVENTO);
    await data.water.addLog({ amountMl: 500, occurredAtUtc: AGORA, timeZoneId: FUSO, source: 'manual' });
    const fila = data.eventQueue.events;
    const original = fila.clear.bind(fila);
    let primeira = true;
    vi.spyOn(fila, 'clear').mockImplementation(() => {
      if (!primeira) return original();
      primeira = false;
      return Dexie.Promise.reject(new Error('fila bloqueada'));
    });
  }

  it('avisa que os dados foram excluídos, sem dizer "Nada foi alterado"', async () => {
    await filaFalhaUmaVez();
    const regiao = await excluirTudo(vi.fn());
    const aviso = await within(regiao).findByRole('alert');
    expect(aviso.textContent ?? '').toMatch(/excluíd/i);
    expect(aviso.textContent ?? '').not.toMatch(/nada foi alterado/i);
  });

  it('os dados principais já foram apagados', async () => {
    await filaFalhaUmaVez();
    const regiao = await excluirTudo(vi.fn());
    await within(regiao).findByRole('alert');
    expect(await db.waterLogs.count()).toBe(0);
    expect(await db.profile.count()).toBe(0);
  });

  it('oferece "Tentar de novo"', async () => {
    await filaFalhaUmaVez();
    const regiao = await excluirTudo(vi.fn());
    expect(await within(regiao).findByRole('button', { name: /^tentar de novo$/i })).toBeTruthy();
  });

  it('não recarrega enquanto a fila não foi limpa', async () => {
    await filaFalhaUmaVez();
    const reload = vi.fn();
    const regiao = await excluirTudo(reload);
    await within(regiao).findByRole('button', { name: /^tentar de novo$/i });
    expect(reload).not.toHaveBeenCalled();
    expect(await data.eventQueue.events.count()).toBe(1);
  });

  it('"Tentar de novo" limpa a fila e recarrega a página', async () => {
    await filaFalhaUmaVez();
    const reload = vi.fn();
    const regiao = await excluirTudo(reload);
    fireEvent.click(await within(regiao).findByRole('button', { name: /^tentar de novo$/i }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(await data.eventQueue.events.count()).toBe(0);
  });

  it('"Tentar de novo" que falha outra vez mantém o aviso e o botão, sem recarregar', async () => {
    await data.eventQueue.events.put(EVENTO);
    vi.spyOn(data.eventQueue.events, 'clear').mockImplementation(() => Dexie.Promise.reject(new Error('fila bloqueada')));
    const reload = vi.fn();
    const regiao = await excluirTudo(reload);
    const botao = await within(regiao).findByRole('button', { name: /^tentar de novo$/i });
    fireEvent.click(botao);
    await waitFor(() => expect(vi.mocked(data.eventQueue.events.clear).mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(await within(regiao).findByRole('button', { name: /^tentar de novo$/i })).toBeTruthy();
    expect(within(regiao).getByRole('alert')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('falha na transação principal: mensagem antiga ("Nada foi alterado"), sem "Tentar de novo"', async () => {
    vi.spyOn(data.deletion, 'deleteEverything').mockRejectedValue(new Error('transação abortada'));
    const reload = vi.fn();
    const regiao = await excluirTudo(reload);
    const aviso = await within(regiao).findByRole('alert');
    expect(aviso.textContent ?? '').toMatch(/nada foi alterado/i);
    expect(within(regiao).queryByRole('button', { name: /tentar de novo/i })).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
