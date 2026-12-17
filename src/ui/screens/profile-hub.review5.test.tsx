// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { ProfileHub, type ProfileSegment } from './profile-hub';

/**
 * Revisão da onda 5 (T-327): com a Evolução aberta, nenhum segmento do Perfil fica
 * `aria-pressed="true"` (só o botão "Evolução"); tocar "Evolução" de novo fecha e
 * volta ao segmento de antes, que fica pressionado outra vez.
 */
const AGORA = '2026-12-16T15:00:00.000Z';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-perfil-rev5-${crypto.randomUUID()}`);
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

function botaoEvolucao(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^evolução$/i });
}

function titulos(): string[] {
  return screen.queryAllByRole('heading', { level: 1 }).map((h) => h.textContent?.trim() ?? '');
}

function pressionados(grupo: HTMLElement): string[] {
  return within(grupo)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => b.textContent?.trim() ?? '');
}

describe('revisão 5: Evolução e os segmentos', () => {
  it('aberta, nenhum segmento fica aria-pressed="true"', async () => {
    render(<Perfil />);
    expect(pressionados(await grupoPerfil())).toEqual(['Nível']);
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    expect(pressionados(await grupoPerfil())).toEqual([]);
  });

  it('tocar "Evolução" de novo volta ao segmento anterior (Ajustes)', async () => {
    render(<Perfil inicial="settings" />);
    await screen.findByRole('heading', { level: 1, name: /^ajustes$/i });
    fireEvent.click(await botaoEvolucao());
    await screen.findByRole('heading', { level: 1, name: /^evolução$/i });
    fireEvent.click(await botaoEvolucao());
    expect(await screen.findByRole('heading', { level: 1, name: /^ajustes$/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: /^evolução$/i })).toBeNull();
    expect(titulos()).toEqual(['Ajustes']);
    expect((await botaoEvolucao()).getAttribute('aria-pressed')).toBe('false');
    expect(pressionados(await grupoPerfil())).toEqual(['Ajustes']);
  });
});
