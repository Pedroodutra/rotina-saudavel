// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import type { CycleEntry } from '../../domain/cycle';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { CycleScreen } from './cycle';

/*
 * Melhorias da revisão (T-112) na tela de Ciclo e na barra de Nível:
 * foco e anúncios, rótulos únicos, "Desfazer" depois de remover, data futura,
 * falha só na releitura e contraste da trilha da barra de nível.
 */

// O vitest não carrega CSS (nem com ?raw): lê os arquivos do disco (a partir da raiz do projeto: no happy-dom, import.meta.url não é file://).
const levelCss = readFileSync(join(process.cwd(), 'src/ui/screens/level.css'), 'utf8');
const themeCss = readFileSync(join(process.cwd(), 'src/ui/styles.css'), 'utf8');

const HOJE = '2026-12-16';
const AMANHA = '2026-12-17';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-ciclo-revisao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await data.cycle.enable(AGORA);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
});

function gravar(entry: Omit<CycleEntry, 'id' | 'createdAtUtc'>): Promise<CycleEntry> {
  return data.cycle.save(entry, AGORA);
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

async function registros(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^registros$/i });
}

async function esperarUmPouco(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
}

describe('CycleScreen — gerência de foco e anúncios (revisão T-112)', () => {
  it('"Editar…" leva o foco ao título "Editar registro", rola até ele e anuncia', async () => {
    const rolar = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = rolar;
    try {
      await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['acne'] });
      render(<CycleScreen data={data} />);
      const item = await within(await registros()).findByRole('listitem');
      fireEvent.click(within(item).getByRole('button', { name: /^editar/i }));

      const titulo = await screen.findByRole('heading', { name: /^editar registro$/i });
      await waitFor(() => expect(document.activeElement).toBe(titulo));
      expect(titulo.getAttribute('tabindex')).toBe('-1');
      expect(rolar).toHaveBeenCalled();
      expect(screen.getByRole('status').textContent).toBe('Registro carregado para edição.');
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('funciona mesmo sem scrollIntoView (happy-dom antigo)', async () => {
    const original = HTMLElement.prototype.scrollIntoView;
    // @ts-expect-error simula ambiente sem a API
    delete HTMLElement.prototype.scrollIntoView;
    try {
      await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [] });
      render(<CycleScreen data={data} />);
      const item = await within(await registros()).findByRole('listitem');
      fireEvent.click(within(item).getByRole('button', { name: /^editar/i }));
      const titulo = await screen.findByRole('heading', { name: /^editar registro$/i });
      await waitFor(() => expect(document.activeElement).toBe(titulo));
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('depois de remover, o foco vai para o próximo item e a remoção é anunciada', async () => {
    await gravar({ entryType: 'daily_log', occurredOn: '2026-12-14', symptoms: [], notes: 'fica' });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [], notes: 'sai' });
    render(<CycleScreen data={data} />);
    const lista = await registros();
    await waitFor(() => expect(within(lista).getAllByRole('listitem')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: /^remover registro do dia de 16\/12\/2026$/i }));

    const proximo = await screen.findByRole('button', { name: /^editar registro do dia de 14\/12\/2026$/i });
    await waitFor(() => expect(document.activeElement).toBe(proximo));
    expect(screen.getByRole('status').textContent).toBe('Registro removido.');
  });

  it('removendo o último item, o foco vai para o título "Registros"', async () => {
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [] });
    render(<CycleScreen data={data} />);
    const item = await within(await registros()).findByRole('listitem');
    fireEvent.click(within(item).getByRole('button', { name: /^remover/i }));

    const titulo = screen.getByRole('heading', { name: /^registros$/i });
    await waitFor(() => expect(document.activeElement).toBe(titulo));
    expect(titulo.getAttribute('tabindex')).toBe('-1');
  });

  it('depois de salvar uma edição, o foco volta ao item editado e "Registro salvo." é anunciado', async () => {
    await gravar({ entryType: 'daily_log', occurredOn: '2026-12-14', symptoms: [] });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [], notes: 'antes' });
    render(<CycleScreen data={data} />);
    const lista = await registros();
    await waitFor(() => expect(within(lista).getAllByRole('listitem')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: /^editar registro do dia de 16\/12\/2026$/i }));
    const form = await screen.findByRole('region', { name: /editar registro/i });
    preencher(within(form).getByLabelText(/observação/i), 'depois');
    fireEvent.click(within(form).getByRole('button', { name: /salvar alterações/i }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Registro salvo.'));
    const editado = await screen.findByRole('button', { name: /^editar registro do dia de 16\/12\/2026$/i });
    await waitFor(() => expect(document.activeElement).toBe(editado));
    expect(within(lista).getByText('depois')).toBeTruthy();
  });

  it('salvar um registro novo anuncia "Registro salvo."', async () => {
    render(<CycleScreen data={data} />);
    const form = await screen.findByRole('region', { name: /novo registro/i });
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Registro salvo.'));
  });
});

describe('CycleScreen — rótulos únicos dos botões (revisão T-112)', () => {
  it('incluem o tipo e, se ainda repetir no mesmo dia, a posição', async () => {
    await gravar({ entryType: 'bleeding_start', occurredOn: HOJE, symptoms: [] });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['acne'] });
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['nausea'] });
    await gravar({ entryType: 'daily_log', occurredOn: '2026-12-10', symptoms: [] });
    render(<CycleScreen data={data} />);
    const lista = await registros();
    await waitFor(() => expect(within(lista).getAllByRole('listitem')).toHaveLength(4));

    const editar = within(lista)
      .getAllByRole('button', { name: /^editar/i })
      .map((b) => b.getAttribute('aria-label'));
    const remover = within(lista)
      .getAllByRole('button', { name: /^remover/i })
      .map((b) => b.getAttribute('aria-label'));

    expect(new Set(editar).size).toBe(4);
    expect(new Set(remover).size).toBe(4);
    expect(editar).toContain('Editar início do sangramento de 16/12/2026');
    expect(editar).toContain('Editar registro do dia de 16/12/2026 (1º)');
    expect(editar).toContain('Editar registro do dia de 16/12/2026 (2º)');
    expect(editar).toContain('Editar registro do dia de 10/12/2026');
    expect(remover).toContain('Remover registro do dia de 16/12/2026 (2º)');
  });
});

describe('CycleScreen — remover com "Desfazer" (revisão T-112)', () => {
  it('"Desfazer" regrava o registro com o mesmo conteúdo e a mesma data de criação, tentando o mesmo id', async () => {
    const original = await gravar({
      entryType: 'bleeding_start',
      occurredOn: HOJE,
      symptoms: ['cramps'],
      energyLevel: 2,
      notes: 'volta',
    });
    render(<CycleScreen data={data} />);
    const item = await within(await registros()).findByRole('listitem');
    fireEvent.click(within(item).getByRole('button', { name: /^remover/i }));

    // A remoção continua imediata, sem confirmação.
    await waitFor(async () => expect(await data.cycle.list()).toHaveLength(0));
    const desfazer = (await screen.findByRole('button', { name: /^desfazer$/i })) as HTMLButtonElement;
    await waitFor(() => expect(desfazer.disabled).toBe(false));

    // Mais tarde: a data de criação não pode virar "agora".
    vi.setSystemTime(new Date('2026-12-16T18:00:00.000Z'));
    const salvar = vi.spyOn(data.cycle, 'save');
    fireEvent.click(desfazer);

    await waitFor(async () => {
      const todos = await data.cycle.list();
      expect(todos).toHaveLength(1);
      const { id: _id, ...semId } = original;
      expect(todos[0]).toMatchObject(semId);
    });
    // Primeiro tenta com o mesmo id e a data de criação original.
    expect(salvar.mock.calls[0]?.[0]).toMatchObject({ id: original.id });
    expect(salvar.mock.calls[0]?.[1]).toBe(original.createdAtUtc);
    expect(within(await registros()).getByText('volta')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^desfazer$/i })).toBeNull());
  });

  it('o botão "Desfazer" some depois de cerca de 10 s', async () => {
    const agendar = vi.spyOn(globalThis, 'setTimeout');
    await gravar({ entryType: 'daily_log', occurredOn: HOJE, symptoms: [] });
    render(<CycleScreen data={data} />);
    const item = await within(await registros()).findByRole('listitem');
    fireEvent.click(within(item).getByRole('button', { name: /^remover/i }));
    await screen.findByRole('button', { name: /^desfazer$/i });

    const chamada = agendar.mock.calls.find(([, ms]) => typeof ms === 'number' && ms >= 8000 && ms <= 15000);
    expect(chamada).toBeTruthy();
    const [callback] = chamada as unknown as [() => void, number];
    act(() => callback());

    await waitFor(() => expect(screen.queryByRole('button', { name: /^desfazer$/i })).toBeNull());
    expect(await data.cycle.list()).toHaveLength(0);
  });
});

describe('CycleScreen — validações e falhas (revisão T-112)', () => {
  it('data futura: alerta ao lado do campo e nada gravado', async () => {
    render(<CycleScreen data={data} />);
    const form = await screen.findByRole('region', { name: /novo registro/i });
    const campo = within(form).getByLabelText(/^data$/i);
    preencher(campo, AMANHA);
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toBe('A data não pode ser depois de hoje.');
    expect(campo.getAttribute('aria-invalid')).toBe('true');
    expect(campo.getAttribute('aria-describedby')).toBe(alerta.id);
    await esperarUmPouco();
    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('salvou mas a releitura falhou: avisa isso, e não "não foi possível salvar"', async () => {
    render(<CycleScreen data={data} />);
    const form = await screen.findByRole('region', { name: /novo registro/i });
    vi.spyOn(data.cycle, 'list').mockRejectedValue(new Error('falha ao decifrar'));
    fireEvent.click(within(form).getByRole('button', { name: /salvar registro/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toBe('Registro salvo, mas não foi possível atualizar a lista.');
    expect(alerta.textContent).not.toMatch(/não foi possível salvar/i);
    expect(await db.cycleEntries.count()).toBe(1);
  });
});

/** Luminância relativa (WCAG 2.x) de "#rrggbb". */
function luminancia(hex: string): number {
  const canais = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = canais.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a: string, b: string): number {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

function tokens(bloco: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of bloco.matchAll(/(--cor-[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) out[m[1] as string] = m[2] as string;
  return out;
}

describe('level.css — contraste da trilha da barra (revisão T-112)', () => {
  it('a borda da trilha usa um token com contraste ≥ 3:1 sobre a superfície, no claro e no escuro', () => {
    const regra = /\.level__bar\s*\{([^}]*)\}/.exec(levelCss)?.[1] ?? '';
    const token = /border(?:-color)?\s*:[^;]*var\((--cor-[\w-]+)\)/.exec(regra)?.[1];
    expect(token).toBeTruthy();

    const inicioEscuro = themeCss.indexOf('prefers-color-scheme: dark');
    expect(inicioEscuro).toBeGreaterThan(0);
    const claro = tokens(themeCss.slice(0, inicioEscuro));
    const escuro = { ...claro, ...tokens(themeCss.slice(inicioEscuro)) };

    for (const tema of [claro, escuro]) {
      const borda = tema[token as string];
      const superficie = tema['--cor-superficie'];
      expect(borda).toBeTruthy();
      expect(superficie).toBeTruthy();
      expect(contraste(borda as string, superficie as string)).toBeGreaterThanOrEqual(3);
    }
  });
});
