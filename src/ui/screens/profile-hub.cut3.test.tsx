// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { ProfileHub, type ProfileSegment } from './profile-hub';

/**
 * T-327 (H25, D3-14): acesso à Evolução pelo Perfil.
 * O teste antigo `app.cut2.test.tsx` fixa os segmentos EXATOS de Perfil (Nível · Ciclo ·
 * Balanço · Ajustes). Por isso a Evolução é um botão "Evolução" logo abaixo do grupo
 * segmentado, fora dele, com `aria-pressed`. Contrato assumido:
 * - Tocar "Evolução" mostra a tela de Evolução (h1 "Evolução") no lugar do segmento
 *   atual; continua um único h1; o botão fica `aria-pressed="true"`.
 * - Tocar qualquer segmento (inclusive o que já estava escolhido) volta para ele e o
 *   botão fica `aria-pressed="false"`.
 */

const AGORA = '2026-12-16T15:00:00.000Z';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-perfil-evolucao-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

/** A casca guarda o segmento; aqui, um estado local faz esse papel. */
function Perfil({ inicial = 'level' }: { inicial?: ProfileSegment }) {
  const [segmento, setSegmento] = useState<ProfileSegment>(inicial);
  return (
    <main>
      <ProfileHub data={data} value={segmento} onChange={setSegmento} />
    </main>
  );
}

async function grupoPerfil(): Promise<HTMLElement> {
  return screen.findByRole('group', { name: 'Perfil' });
}

function segmentos(grupo: HTMLElement): string[] {
  return within(grupo)
    .getAllByRole('button')
    .map((b) => b.textContent?.trim() ?? '');
}

function botaoEvolucao(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^evolução$/i });
}

function titulos(): string[] {
  return screen.queryAllByRole('heading', { level: 1 }).map((h) => h.textContent?.trim() ?? '');
}

describe('Perfil: botão "Evolução"', () => {
  it('existe um botão "Evolução" no Perfil', async () => {
    render(<Perfil />);
    expect(await botaoEvolucao()).toBeTruthy();
  });

  it('o botão fica fora do grupo segmentado, e os segmentos continuam Nível · Ajustes', async () => {
    render(<Perfil />);
    const grupo = await grupoPerfil();
    const botao = await botaoEvolucao();
    expect(grupo.contains(botao)).toBe(false);
    expect(segmentos(grupo)).toEqual(['Nível', 'Ajustes']);
  });

  it('vem logo abaixo do grupo segmentado', async () => {
    render(<Perfil />);
    const grupo = await grupoPerfil();
    const botao = await botaoEvolucao();
    expect(grupo.compareDocumentPosition(botao) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('com o Balanço ligado, os segmentos continuam exatos (Nível · Balanço · Ajustes)', async () => {
    await data.energy.enable(AGORA);
    render(<Perfil />);
    await botaoEvolucao();
    await waitFor(async () => expect(segmentos(await grupoPerfil())).toEqual(['Nível', 'Balanço', 'Ajustes']));
  });

  it('começa com aria-pressed="false"', async () => {
    render(<Perfil />);
    expect((await botaoEvolucao()).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('Perfil → Evolução', () => {
  it('tocar "Evolução" mostra a tela de Evolução no lugar de Nível', async () => {
    render(<Perfil />);
    await screen.findByRole('heading', { level: 1, name: /^nível$/i });
    fireEvent.click(await botaoEvolucao());
    expect(await screen.findByRole('heading', { level: 1, name: /^evolução$/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: /^nível$/i })).toBeNull();
  });

  it('continua um único h1', async () => {
    render(<Perfil />);
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    expect(titulos()).toEqual(['Evolução']);
  });

  it('aberta, o botão fica aria-pressed="true"', async () => {
    render(<Perfil />);
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    expect((await botaoEvolucao()).getAttribute('aria-pressed')).toBe('true');
  });

  it('tocar o segmento "Nível" (o mesmo de antes) volta para Nível', async () => {
    render(<Perfil />);
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    fireEvent.click(within(await grupoPerfil()).getByRole('button', { name: 'Nível' }));
    expect(await screen.findByRole('heading', { level: 1, name: /^nível$/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: /^evolução$/i })).toBeNull();
    expect((await botaoEvolucao()).getAttribute('aria-pressed')).toBe('false');
  });

  it('tocar "Ajustes" sai da Evolução e abre Ajustes', async () => {
    render(<Perfil />);
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    fireEvent.click(within(await grupoPerfil()).getByRole('button', { name: 'Ajustes' }));
    expect(await screen.findByRole('heading', { level: 1, name: /^ajustes$/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: /^evolução$/i })).toBeNull();
  });
});
