// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { IOS_SHORTCUT_NAME, type AlarmPlatform } from '../../domain/alarm';
import { decryptBackup } from '../../domain/backup';
import { GENERIC_REMINDER_TEXT, scheduleFingerprint } from '../../domain/ics';
import { deviceTimeZone } from '../../domain/time';
import type { ScreenProps } from '../tabs';
import { SettingsScreen } from './settings';

/**
 * Contrato fixado por estes testes (T-013):
 * - `SettingsScreen` aceita, além de `data`, as props opcionais:
 *   - `platform?: AlarmPlatform` — sem ela, a tela detecta pelo `navigator.userAgent`;
 *   - `reload?: () => void` — sem ela, usa `location.reload()`; chamada depois de "Excluir tudo".
 * - Entrega de arquivo (.ics e backup): se `navigator.canShare({ files })` for verdadeiro,
 *   chama `navigator.share({ files: [file] })`; senão baixa com
 *   `URL.createObjectURL(file)` + `<a download="nome">` + `click()`.
 */
type SettingsTestProps = ScreenProps & { platform?: AlarmPlatform; reload?: () => void };
const Tela = SettingsScreen as ComponentType<SettingsTestProps>;

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const REMEDIO = 'Vitamina D';
const SENHA = 'senha-forte-123';
// PBKDF2 de verdade (600k iterações) em exportar/importar.
const LENTO = 30_000;

let db: RotinaDB;
let data: DataLayer;
let share: Mock<(dados: { files: File[] }) => Promise<void>> | undefined;
let criarUrl: Mock<(obj: Blob) => string>;
let clique: Mock<(this: HTMLAnchorElement) => void>;
let downloads: Array<{ nome: string; arquivo: Blob }>;

beforeEach(async () => {
  db = new RotinaDB(`teste-ajustes-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');

  downloads = [];
  share = undefined;
  criarUrl = vi.fn<(obj: Blob) => string>(() => 'blob:teste');
  Object.defineProperty(URL, 'createObjectURL', { value: criarUrl, configurable: true, writable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true });
  clique = vi.fn(function (this: HTMLAnchorElement) {
    const arquivo = criarUrl.mock.calls.at(-1)?.[0];
    if (this.download && arquivo) downloads.push({ nome: this.download, arquivo });
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(clique);
  semCompartilhar();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  semCompartilhar();
  await db.delete();
});

function comCompartilhar(): void {
  share = vi.fn<(dados: { files: File[] }) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true, writable: true });
}

function semCompartilhar(): void {
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true, writable: true });
}

/** Arquivo entregue por share (se houver) ou por download. */
async function arquivoEntregue(): Promise<File> {
  return waitFor(() => {
    const compartilhado = share?.mock.calls.at(-1)?.[0].files[0];
    if (compartilhado) return compartilhado;
    const baixado = downloads.at(-1)?.arquivo;
    if (baixado instanceof File) return baixado;
    throw new Error('nenhum arquivo entregue ainda');
  });
}

async function configurarAgua(): Promise<void> {
  await data.water.saveConfig(
    { start: '09:00', end: '11:00', intervalMinutes: 60 },
    { suggestedAmountMl: 250, quickAmountsMl: [150, 250, 500] },
    FUSO,
    HOJE,
  );
}

async function cadastrarRemedio(nome = REMEDIO): Promise<void> {
  await data.medication.create({ name: nome, instructions: '1 cápsula' }, { type: 'daily', times: ['08:00', '20:00'] }, HOJE);
}

async function fingerprintAtual(): Promise<string> {
  const agua = await data.water.getConfig();
  const remedios = await data.medication.listActive();
  return scheduleFingerprint([...(agua ? [agua.plan] : []), ...remedios.map((r) => r.recurrence)]);
}

async function exportarCalendario(): Promise<string> {
  fireEvent.click(await screen.findByRole('button', { name: /exportar para o calendário/i }));
  return (await arquivoEntregue()).text();
}

function linkDeAlarme(hora: string): HTMLAnchorElement {
  const link = screen
    .getAllByRole('link', { name: /criar alarme/i })
    .find((a) => a.textContent?.includes(hora) || a.getAttribute('aria-label')?.includes(hora));
  if (!link) throw new Error(`sem "Criar alarme" para ${hora}`);
  return link as HTMLAnchorElement;
}

// ---------------------------------------------------------------------------
// H7 — Calendário
// ---------------------------------------------------------------------------

describe('SettingsScreen — exportar para o Calendário (H7)', () => {
  it('com Compartilhar disponível, entrega um arquivo .ics pelo navigator.share', async () => {
    comCompartilhar();
    await configurarAgua();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /exportar para o calendário/i }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const arquivo = share?.mock.calls[0]?.[0].files[0];
    expect(arquivo).toBeInstanceOf(File);
    expect(arquivo?.name).toMatch(/\.ics$/);
    expect(arquivo?.type).toMatch(/^text\/calendar/);
    expect(await arquivo?.text()).toContain('BEGIN:VCALENDAR');
    expect(downloads).toHaveLength(0);
  });

  it('sem Compartilhar, baixa o arquivo .ics', async () => {
    await configurarAgua();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /exportar para o calendário/i }));

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]?.nome).toMatch(/\.ics$/);
    expect(await downloads[0]?.arquivo.text()).toContain('BEGIN:VEVENT');
  });

  it('por padrão o .ics usa o texto genérico e não mostra o nome do remédio', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} />);

    const ics = await exportarCalendario();

    expect(ics).toContain(GENERIC_REMINDER_TEXT);
    expect(ics).not.toContain(REMEDIO);
  });

  it('marcar "Mostrar detalhes nos lembretes" grava showReminderDetails no perfil', async () => {
    render(<Tela data={data} />);

    const opcao = await screen.findByRole('checkbox', { name: /mostrar detalhes nos lembretes/i });
    expect((opcao as HTMLInputElement).checked).toBe(false);
    fireEvent.click(opcao);

    await waitFor(async () => expect((await data.profile.get())?.showReminderDetails).toBe(true));
  });

  it('com detalhes ligados, o .ics mostra o nome do remédio', async () => {
    await cadastrarRemedio();
    await data.profile.update({ showReminderDetails: true });
    render(<Tela data={data} />);

    const ics = await exportarCalendario();

    expect(ics).toContain(REMEDIO);
  });

  it('exportar grava o fingerprint dos horários atuais no perfil', async () => {
    await configurarAgua();
    await cadastrarRemedio();
    render(<Tela data={data} />);

    await exportarCalendario();

    const esperado = await fingerprintAtual();
    await waitFor(async () => expect((await data.profile.get())?.lastIcsExportFingerprint).toBe(esperado));
  });

  it('avisa "horários mudaram, exporte de novo" quando o fingerprint salvo difere do atual', async () => {
    await configurarAgua();
    await data.profile.update({ lastIcsExportFingerprint: 'fingerprint-antigo' });
    render(<Tela data={data} />);

    expect(await screen.findByText(/horários mudaram.*exporte de novo/i)).toBeTruthy();
  });

  it('não avisa quando o fingerprint salvo é igual ao atual', async () => {
    await configurarAgua();
    await data.profile.update({ lastIcsExportFingerprint: await fingerprintAtual() });
    render(<Tela data={data} />);

    await screen.findByRole('button', { name: /exportar para o calendário/i });
    // Dá tempo de a tela terminar de carregar do IndexedDB.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/horários mudaram/i)).toBeNull();
  });

  it('depois de exportar de novo, o aviso some', async () => {
    await configurarAgua();
    await data.profile.update({ lastIcsExportFingerprint: 'fingerprint-antigo' });
    render(<Tela data={data} />);

    await screen.findByText(/horários mudaram/i);
    await exportarCalendario();

    await waitFor(() => expect(screen.queryByText(/horários mudaram/i)).toBeNull());
  });
});

// ---------------------------------------------------------------------------
// H7 — Criar alarme
// ---------------------------------------------------------------------------

describe('SettingsScreen — criar alarme (H7)', () => {
  it('no Android mostra um "Criar alarme" por horário de medicamento, com link intent SET_ALARM', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} platform="android" />);

    await waitFor(() => linkDeAlarme('20:00'));
    const manha = linkDeAlarme('08:00').getAttribute('href') ?? '';
    const noite = linkDeAlarme('20:00').getAttribute('href') ?? '';
    expect(manha).toMatch(/^intent:#Intent;action=android\.intent\.action\.SET_ALARM;/);
    expect(manha).toContain('HOUR=8;');
    expect(manha).toContain('MINUTES=0;');
    expect(noite).toContain('HOUR=20;');
  });

  it('no Android o rótulo do alarme é genérico por padrão', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} platform="android" />);

    const href = await waitFor(() => linkDeAlarme('08:00').getAttribute('href') ?? '');
    expect(href).not.toContain(encodeURIComponent(REMEDIO));
    expect(href).not.toContain('Vitamina');
  });

  it('no Android, com detalhes ligados, o rótulo do alarme traz o nome do remédio', async () => {
    await cadastrarRemedio();
    await data.profile.update({ showReminderDetails: true });
    render(<Tela data={data} platform="android" />);

    const href = await waitFor(() => linkDeAlarme('08:00').getAttribute('href') ?? '');
    expect(href).toContain(encodeURIComponent(REMEDIO));
  });

  it('no iPhone o link usa o Atalho (shortcuts://) com o horário', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} platform="ios" />);

    const href = await waitFor(() => linkDeAlarme('08:00').getAttribute('href') ?? '');
    expect(href).toMatch(/^shortcuts:\/\/run-shortcut\?/);
    expect(href).toContain(`name=${encodeURIComponent(IOS_SHORTCUT_NAME)}`);
    expect(href).toContain(`text=${encodeURIComponent('08:00')}`);
  });

  it('no iPhone mostra instruções para instalar o Atalho uma vez', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} platform="ios" />);

    await waitFor(() => linkDeAlarme('08:00'));
    const texto = document.body.textContent ?? '';
    expect(texto).toContain(IOS_SHORTCUT_NAME);
    expect(texto).toMatch(/instal/i);
    expect(texto).toMatch(/uma vez/i);
  });

  it('em outras plataformas não há link "Criar alarme"', async () => {
    await cadastrarRemedio();
    render(<Tela data={data} platform="other" />);

    await screen.findByRole('button', { name: /exportar para o calendário/i });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryAllByRole('link', { name: /criar alarme/i })).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// H8 — Backup
// ---------------------------------------------------------------------------

function preencherSenhaDeExportacao(senha: string, repetida: string): void {
  fireEvent.input(screen.getByLabelText(/^senha do backup$/i), { target: { value: senha } });
  fireEvent.input(screen.getByLabelText(/^repita a senha$/i), { target: { value: repetida } });
}

describe('SettingsScreen — exportar backup (H8)', () => {
  it('senha com menos de 8 caracteres mostra erro e não gera arquivo', async () => {
    comCompartilhar();
    render(<Tela data={data} />);

    await screen.findByLabelText(/^senha do backup$/i);
    preencherSenhaDeExportacao('1234567', '1234567');
    fireEvent.click(screen.getByRole('button', { name: /exportar backup/i }));

    expect(await screen.findByText(/pelo menos 8 caracteres/i)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
  });

  it('senha e confirmação diferentes mostram erro e não geram arquivo', async () => {
    comCompartilhar();
    render(<Tela data={data} />);

    await screen.findByLabelText(/^senha do backup$/i);
    preencherSenhaDeExportacao(SENHA, `${SENHA}x`);
    fireEvent.click(screen.getByRole('button', { name: /exportar backup/i }));

    expect(await screen.findByText(/as senhas não conferem/i)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
  });

  it(
    'com senha válida, entrega pelo Compartilhar um backup que abre com a mesma senha',
    async () => {
      comCompartilhar();
      await cadastrarRemedio();
      render(<Tela data={data} />);

      await screen.findByLabelText(/^senha do backup$/i);
      preencherSenhaDeExportacao(SENHA, SENHA);
      fireEvent.click(screen.getByRole('button', { name: /exportar backup/i }));

      await waitFor(() => expect(share).toHaveBeenCalledTimes(1), { timeout: LENTO });
      const arquivo = share?.mock.calls[0]?.[0].files[0];
      expect(arquivo?.name).toMatch(/\.json$/);
      const payload = await decryptBackup((await arquivo?.text()) ?? '', SENHA);
      expect(payload.tables.medicationPlans).toHaveLength(1);
    },
    LENTO,
  );

  it(
    'sem Compartilhar, baixa o arquivo de backup',
    async () => {
      render(<Tela data={data} />);

      await screen.findByLabelText(/^senha do backup$/i);
      preencherSenhaDeExportacao(SENHA, SENHA);
      fireEvent.click(screen.getByRole('button', { name: /exportar backup/i }));

      await waitFor(() => expect(downloads).toHaveLength(1), { timeout: LENTO });
      expect(downloads[0]?.nome).toMatch(/\.json$/);
    },
    LENTO,
  );

  it(
    'exportar o backup grava a data do último backup no perfil',
    async () => {
      render(<Tela data={data} />);

      await screen.findByLabelText(/^senha do backup$/i);
      preencherSenhaDeExportacao(SENHA, SENHA);
      fireEvent.click(screen.getByRole('button', { name: /exportar backup/i }));

      await waitFor(async () => expect((await data.profile.get())?.lastBackupAtUtc).toMatch(/^\d{4}-\d{2}-\d{2}T/), {
        timeout: LENTO,
      });
    },
    LENTO,
  );
});

const MSG_SENHA = /senha errada ou arquivo alterado/i;
const MSG_VERSAO = /versão mais nova do app/i;
const MSG_FORMATO = /não é um backup válido/i;
const CONFIRMAR_IMPORTACAO = /substituir dados/i;

/** Backup real com um remédio "Backup Antigo"; depois o banco passa a ter só "Remédio Novo". */
async function prepararBackup(): Promise<string> {
  await cadastrarRemedio('Backup Antigo');
  const texto = await (await data.backup.exportFile(SENHA)).text();
  await data.deletion.deleteModule('medication');
  await cadastrarRemedio('Remédio Novo');
  return texto;
}

async function nomesDosRemedios(): Promise<string[]> {
  return (await data.medication.listActive()).map((r) => r.plan.name);
}

async function escolherArquivoEImportar(texto: string, senha: string): Promise<void> {
  const arquivo = new File([texto], 'backup.json', { type: 'application/json' });
  const entrada = await screen.findByLabelText(/^arquivo de backup$/i);
  fireEvent.change(entrada, { target: { files: [arquivo] } });
  fireEvent.input(screen.getByLabelText(/^senha do arquivo$/i), { target: { value: senha } });
  fireEvent.click(screen.getByRole('button', { name: /importar backup/i }));
}

/** A tela pode validar antes ou depois da confirmação; confirma se pedir. */
async function confirmarSePedir(mensagem: RegExp): Promise<void> {
  const botao = await waitFor(
    () => {
      const confirmar = screen.queryByRole('button', { name: CONFIRMAR_IMPORTACAO });
      if (confirmar) return confirmar;
      if (screen.queryByText(mensagem)) return null;
      throw new Error('nem confirmação nem mensagem ainda');
    },
    { timeout: LENTO },
  );
  if (botao) fireEvent.click(botao);
}

describe('SettingsScreen — importar backup (H8)', () => {
  it(
    'pede confirmação antes de substituir: sem confirmar, os dados não mudam',
    async () => {
      const texto = await prepararBackup();
      render(<Tela data={data} />);

      await escolherArquivoEImportar(texto, SENHA);

      await screen.findByRole('button', { name: CONFIRMAR_IMPORTACAO }, { timeout: LENTO });
      expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
    },
    LENTO,
  );

  it(
    'confirmar substitui os dados atuais pelos do backup',
    async () => {
      const texto = await prepararBackup();
      render(<Tela data={data} />);

      await escolherArquivoEImportar(texto, SENHA);
      fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_IMPORTACAO }, { timeout: LENTO }));

      await waitFor(async () => expect(await nomesDosRemedios()).toEqual(['Backup Antigo']), { timeout: LENTO });
    },
    LENTO,
  );

  it(
    'cancelar a confirmação não altera os dados',
    async () => {
      const texto = await prepararBackup();
      render(<Tela data={data} />);

      await escolherArquivoEImportar(texto, SENHA);
      await screen.findByRole('button', { name: CONFIRMAR_IMPORTACAO }, { timeout: LENTO });
      fireEvent.click(screen.getByRole('button', { name: /^cancelar$/i }));

      await waitFor(() => expect(screen.queryByRole('button', { name: CONFIRMAR_IMPORTACAO })).toBeNull());
      expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
    },
    LENTO,
  );

  it(
    'senha errada mostra "senha errada ou arquivo alterado" e não altera os dados',
    async () => {
      const texto = await prepararBackup();
      render(<Tela data={data} />);

      await escolherArquivoEImportar(texto, 'outra-senha-999');
      await confirmarSePedir(MSG_SENHA);

      expect(await screen.findByText(MSG_SENHA, {}, { timeout: LENTO })).toBeTruthy();
      expect(screen.queryByText(MSG_VERSAO)).toBeNull();
      expect(screen.queryByText(MSG_FORMATO)).toBeNull();
      expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
    },
    LENTO,
  );

  it(
    'arquivo adulterado mostra "senha errada ou arquivo alterado" e não altera os dados',
    async () => {
      const envelope = JSON.parse(await prepararBackup()) as { ciphertextB64: string };
      const primeiro = envelope.ciphertextB64[0] === 'A' ? 'B' : 'A';
      envelope.ciphertextB64 = primeiro + envelope.ciphertextB64.slice(1);
      render(<Tela data={data} />);

      await escolherArquivoEImportar(JSON.stringify(envelope), SENHA);
      await confirmarSePedir(MSG_SENHA);

      expect(await screen.findByText(MSG_SENHA, {}, { timeout: LENTO })).toBeTruthy();
      expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
    },
    LENTO,
  );

  it(
    'backup de versão futura mostra "versão mais nova do app" e não altera os dados',
    async () => {
      const envelope = JSON.parse(await prepararBackup()) as { version: number };
      envelope.version = 99;
      render(<Tela data={data} />);

      await escolherArquivoEImportar(JSON.stringify(envelope), SENHA);
      await confirmarSePedir(MSG_VERSAO);

      expect(await screen.findByText(MSG_VERSAO, {}, { timeout: LENTO })).toBeTruthy();
      expect(screen.queryByText(MSG_SENHA)).toBeNull();
      expect(screen.queryByText(MSG_FORMATO)).toBeNull();
      expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
    },
    LENTO,
  );

  it('arquivo que não é backup mostra "não é um backup válido" e não altera os dados', async () => {
    await cadastrarRemedio('Remédio Novo');
    render(<Tela data={data} />);

    await escolherArquivoEImportar('isto não é um backup', SENHA);
    await confirmarSePedir(MSG_FORMATO);

    expect(await screen.findByText(MSG_FORMATO)).toBeTruthy();
    expect(screen.queryByText(MSG_SENHA)).toBeNull();
    expect(screen.queryByText(MSG_VERSAO)).toBeNull();
    expect(await nomesDosRemedios()).toEqual(['Remédio Novo']);
  });
});

// ---------------------------------------------------------------------------
// H9 — Excluir dados
// ---------------------------------------------------------------------------

const CONFIRMAR_EXCLUSAO = /sim, excluir/i;

describe('SettingsScreen — excluir dados (H9)', () => {
  it('"Excluir dados de Água" pede confirmação; sem confirmar nada é apagado', async () => {
    await configurarAgua();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /excluir dados de água/i }));

    await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO });
    expect(await data.water.getConfig()).toBeDefined();
  });

  it('confirmar a exclusão de Água apaga só a água', async () => {
    await configurarAgua();
    await cadastrarRemedio();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /excluir dados de água/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(async () => expect(await data.water.getConfig()).toBeUndefined());
    expect(await nomesDosRemedios()).toEqual([REMEDIO]);
  });

  it('confirmar a exclusão de Remédios apaga só os remédios', async () => {
    await configurarAgua();
    await cadastrarRemedio();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /excluir dados de remédios/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(async () => expect(await nomesDosRemedios()).toEqual([]));
    expect(await data.water.getConfig()).toBeDefined();
  });

  it('confirmar a exclusão de Treino apaga os dados de treino', async () => {
    await data.training.saveExercise({
      id: 'ex-proprio',
      name: 'Prancha',
      instructions: 'Segure a posição',
      primaryGroup: 'core',
      equipment: 'nenhum',
      trackingMode: 'duration_seconds',
      builtIn: false,
    });
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /excluir dados de treino/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(async () => expect(await db.exercises.count()).toBe(0));
  });

  it('cancelar "Excluir tudo" não apaga nada nem recarrega', async () => {
    const reload = vi.fn();
    await cadastrarRemedio();
    render(<Tela data={data} reload={reload} />);

    fireEvent.click(await screen.findByRole('button', { name: /^excluir tudo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^cancelar$/i }));

    await waitFor(() => expect(screen.queryByRole('button', { name: CONFIRMAR_EXCLUSAO })).toBeNull());
    expect(await nomesDosRemedios()).toEqual([REMEDIO]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('confirmar "Excluir tudo" apaga dados, perfil e chave local', async () => {
    await configurarAgua();
    await cadastrarRemedio();
    render(<Tela data={data} reload={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: /^excluir tudo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(async () => {
      expect(await db.medicationPlans.count()).toBe(0);
      expect(await db.waterSettings.count()).toBe(0);
      expect(await db.profile.count()).toBe(0);
      expect(await db.keys.count()).toBe(0);
    });
  });

  it('depois de "Excluir tudo" a página recarrega', async () => {
    const reload = vi.fn();
    await cadastrarRemedio();
    render(<Tela data={data} reload={reload} />);

    fireEvent.click(await screen.findByRole('button', { name: /^excluir tudo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(await db.medicationPlans.count()).toBe(0);
  });
});
