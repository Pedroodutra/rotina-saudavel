// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../data';
import { RotinaDB } from '../data/db';
import { ADULT_NOTICE_VERSION } from '../data/repositories/profile-repo';
import type { TrainingPlan } from '../domain/training/types';
import { App } from './app';
import { TABS } from './tabs';

// Quarta-feira, 16/12/2026. Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
const AGORA = '2026-12-16T15:00:00.000Z';

let db: RotinaDB;
let data: DataLayer;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-app-${crypto.randomUUID()}`);
  data = createDataLayer(db);
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.delete();
});

async function confirmarMaioridadeAntes(): Promise<void> {
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
}

async function barraDeAbas(): Promise<HTMLElement> {
  return screen.findByRole('navigation', { name: /seções/i });
}

describe('App — portão 18+ (H2)', () => {
  it('na primeira abertura mostra a confirmação de 18 anos ou mais', async () => {
    render(<App data={data} />);

    expect(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i })).toBeTruthy();
  });

  it('sem confirmar 18+ nenhuma aba é exibida', async () => {
    render(<App data={data} />);
    await screen.findByRole('button', { name: /tenho 18 anos ou mais/i });

    expect(screen.queryByRole('navigation')).toBeNull();
    for (const tab of TABS) {
      expect(screen.queryByRole('button', { name: tab.label })).toBeNull();
    }
  });

  it('recusar mostra o bloqueio e continua sem abas', async () => {
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /tenho menos de 18 anos/i }));

    expect(await screen.findByText(/somente para maiores de 18 anos/i)).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('recusar não grava perfil', async () => {
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /tenho menos de 18 anos/i }));
    await screen.findByText(/somente para maiores de 18 anos/i);

    expect(await data.profile.get()).toBeUndefined();
  });

  it('confirmar grava o instante da confirmação e a versão do texto, sem data de nascimento', async () => {
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i }));

    await waitFor(async () => {
      const perfil = await data.profile.get();
      expect(perfil?.adultConfirmedAt).toBe(AGORA);
      expect(perfil?.adultNoticeVersion).toBe(ADULT_NOTICE_VERSION);
    });
    const perfil = await data.profile.get();
    expect(Object.keys(perfil ?? {}).some((k) => /birth|nasc/i.test(k))).toBe(false);
  });

  it('confirmar mostra a barra de abas com Hoje selecionada', async () => {
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /tenho 18 anos ou mais/i }));

    const nav = await barraDeAbas();
    expect(within(nav).getByRole('button', { name: 'Hoje' }).getAttribute('aria-current')).toBe('page');
  });

  it('com maioridade já confirmada abre direto nas abas, sem onboarding', async () => {
    await confirmarMaioridadeAntes();
    render(<App data={data} />);

    await barraDeAbas();
    expect(screen.queryByRole('button', { name: /tenho 18 anos ou mais/i })).toBeNull();
  });
});

describe('App — barra de abas acessível', () => {
  beforeEach(async () => {
    await confirmarMaioridadeAntes();
  });

  it('tem um botão rotulado para cada aba registrada, na ordem do registro', async () => {
    render(<App data={data} />);

    const nav = await barraDeAbas();
    const botoes = within(nav).getAllByRole('button');
    expect(botoes.map((b) => b.textContent?.trim())).toEqual(TABS.map((t) => t.label));
    for (const botao of botoes) expect(botao.getAttribute('type')).toBe('button');
  });

  it('só a aba atual tem aria-current="page"', async () => {
    render(<App data={data} />);

    const nav = await barraDeAbas();
    const atuais = within(nav)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-current') === 'page');
    expect(atuais.map((b) => b.textContent?.trim())).toEqual(['Hoje']);
  });

  it('tocar numa aba move aria-current para ela', async () => {
    render(<App data={data} />);

    const nav = await barraDeAbas();
    fireEvent.click(within(nav).getByRole('button', { name: 'Treino' }));

    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: 'Treino' }).getAttribute('aria-current')).toBe('page');
    });
    expect(within(nav).getByRole('button', { name: 'Hoje' }).getAttribute('aria-current')).toBeNull();
  });

  it('inicializa a cifra de campos antes de exibir as abas', async () => {
    render(<App data={data} />);

    await barraDeAbas();
    await expect(data.cipher.encrypt('teste')).resolves.toBeTruthy();
  });

  it('não mostra aviso de nova versão quando não há atualização', async () => {
    render(<App data={data} />);

    await barraDeAbas();
    expect(screen.queryByText(/nova versão disponível/i)).toBeNull();
  });
});

describe('App — Hoje abre o treino (H6)', () => {
  it('"Abrir treino" na linha do tempo leva à aba Treino', async () => {
    await confirmarMaioridadeAntes();
    const plano: TrainingPlan = {
      id: 'plano-ab',
      name: 'AB',
      revision: 1,
      days: [
        { id: 'dia-a', label: 'A', exercises: [] },
        { id: 'dia-b', label: 'B', exercises: [] },
      ],
      allowedWeekdays: [0, 1, 2, 3, 4, 5, 6],
      isActive: true,
    };
    await data.training.savePlan(plano);
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /abrir treino/i }));

    const nav = await barraDeAbas();
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: 'Treino' }).getAttribute('aria-current')).toBe('page');
    });
  });
});
