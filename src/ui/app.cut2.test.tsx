// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../data';
import { RotinaDB } from '../data/db';
import { deviceTimeZone } from '../domain/time';
import type { TrainingPlan } from '../domain/training/types';
import { App } from './app';
import { TABS } from './tabs';

/**
 * Contrato da casca do corte 2 (T-115 / D12), fixado por estes testes:
 *
 * Abas (`TABS`, nesta ordem): ids `today · training · health · focus · profile`,
 * rótulos `Hoje · Treino · Saúde · Foco · Perfil`. Barra `<nav aria-label="Seções">` com um
 * `<button type="button">` por aba; só a atual tem `aria-current="page"` (padrão do corte 1).
 *
 * Saúde (`HealthHub`): `Segmented` com `role="group"` e nome acessível **"Saúde"**, segmentos
 * **Água · Alimentação · Remédios** (botões com `aria-pressed`). Abre em **Água**. Cada segmento
 * renderiza a tela já existente, com o próprio `<h1>` (Água / Alimentação / Remédios).
 *
 * Perfil (`ProfileHub`): `Segmented` com nome acessível **"Perfil"**, segmentos
 * **Nível · Ciclo · Balanço · Ajustes**; Ciclo só com `data.cycle.isEnabled()`, Balanço só com
 * `data.energy.isEnabled()`. Abre em **Nível**. `<h1>` das telas: Nível / Ciclo / Balanço / Ajustes.
 * O hub relê os módulos toda vez que é aberto e quando o `SettingsScreen` chama `onModulesChanged`:
 * ligar/desligar em Ajustes atualiza os segmentos na hora, sem recarregar e sem remontar Ajustes
 * (a mensagem de status "Ciclo ligado." continua visível e o segmento Ajustes continua escolhido).
 * Se o segmento escolhido some (módulo desligado), o hub volta para Nível.
 *
 * Um único `<h1>` visível no `<main>`: o hub não acrescenta título próprio; o grupo segmentado
 * dá o contexto. Nenhuma aba mostra "Em construção.".
 *
 * Hoje: "Abrir Foco" (com Foco em andamento) leva à aba Foco; "Abrir treino" continua levando a Treino.
 *
 * Decisão — segmento lembrado: o segmento escolhido em Saúde e em Perfil **se mantém ao sair e voltar
 * para a aba** enquanto o app está aberto (estado em memória, guardado na casca). Não é gravado:
 * abrir o app de novo começa em Água / Nível.
 *
 * Teclado: os segmentos são botões nativos (Tab chega neles; Enter/Espaço geram `click`). Depois de
 * trocar de segmento, o foco continua no botão escolhido (o grupo não é remontado).
 */

// Quarta-feira, 16/12/2026. Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
const AGORA = '2026-12-16T15:00:00.000Z';
const FUSO = deviceTimeZone();
const ESPERA = { timeout: 3000 };

const ROTULOS_ABAS = ['Hoje', 'Treino', 'Saúde', 'Foco', 'Perfil'];
const IDS_ABAS = ['today', 'training', 'health', 'focus', 'profile'];
const SEGMENTOS_SAUDE = ['Água', 'Alimentação', 'Remédios'];

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-app-c2-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
});

async function barraDeAbas(): Promise<HTMLElement> {
  return screen.findByRole('navigation', { name: /seções/i }, ESPERA);
}

async function abrirAba(rotulo: string): Promise<HTMLElement> {
  const nav = await barraDeAbas();
  fireEvent.click(within(nav).getByRole('button', { name: rotulo }));
  await waitFor(() => {
    expect(within(nav).getByRole('button', { name: rotulo }).getAttribute('aria-current')).toBe('page');
  }, ESPERA);
  return nav;
}

async function titulo(nome: string): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 1, name: nome }, ESPERA);
}

async function grupo(nome: 'Saúde' | 'Perfil'): Promise<HTMLElement> {
  return screen.findByRole('group', { name: nome }, ESPERA);
}

function segmentos(g: HTMLElement): string[] {
  return within(g)
    .getAllByRole('button')
    .map((b) => b.textContent?.trim() ?? '');
}

function pressionados(g: HTMLElement): string[] {
  return within(g)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => b.textContent?.trim() ?? '');
}

async function escolher(nomeGrupo: 'Saúde' | 'Perfil', segmento: string): Promise<void> {
  const g = await grupo(nomeGrupo);
  fireEvent.click(within(g).getByRole('button', { name: segmento }));
  await waitFor(() => {
    expect(within(g).getByRole('button', { name: segmento }).getAttribute('aria-pressed')).toBe('true');
  }, ESPERA);
}

async function esperarSegmentosDePerfil(esperado: string[]): Promise<void> {
  await waitFor(async () => {
    expect(segmentos(await grupo('Perfil'))).toEqual(esperado);
  }, ESPERA);
}

function titulosNoMain(): string[] {
  return within(screen.getByRole('main'))
    .queryAllByRole('heading', { level: 1 })
    .map((h) => h.textContent?.trim() ?? '');
}

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------

describe('App (corte 2) — cinco abas', () => {
  it('o registro TABS tem os ids today · training · health · focus · profile, nesta ordem', () => {
    expect(TABS.map((t) => t.id as string)).toEqual(IDS_ABAS);
  });

  it('a barra mostra Hoje · Treino · Saúde · Foco · Perfil, nesta ordem', async () => {
    render(<App data={data} />);

    const nav = await barraDeAbas();
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(ROTULOS_ABAS);
  });

  it('as abas antigas Água, Remédios e Ajustes não estão mais na barra', async () => {
    render(<App data={data} />);

    const nav = await barraDeAbas();
    for (const antiga of ['Água', 'Remédios', 'Ajustes']) {
      expect(within(nav).queryByRole('button', { name: antiga })).toBeNull();
    }
  });

  it.each([
    ['Treino', 'Treino'],
    ['Saúde', 'Água'],
    ['Foco', 'Foco'],
    ['Perfil', 'Nível'],
  ])('tocar em %s marca só ela com aria-current e mostra o título %s', async (aba, h1) => {
    render(<App data={data} />);

    const nav = await abrirAba(aba);

    const atuais = within(nav)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-current') === 'page')
      .map((b) => b.textContent?.trim());
    expect(atuais).toEqual([aba]);
    expect(await titulo(h1)).toBeTruthy();
  });

  it('nenhuma das cinco abas mostra "Em construção."', async () => {
    render(<App data={data} />);

    for (const [aba, h1] of [
      ['Hoje', 'Hoje'],
      ['Treino', 'Treino'],
      ['Saúde', 'Água'],
      ['Foco', 'Foco'],
      ['Perfil', 'Nível'],
    ] as const) {
      await abrirAba(aba);
      await titulo(h1);
      expect(screen.queryByText(/em construção/i)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// Saúde
// ---------------------------------------------------------------------------

describe('App (corte 2) — Saúde com segmentos Água · Alimentação · Remédios', () => {
  it('a aba Saúde mostra o grupo "Saúde" com Água · Alimentação · Remédios, nesta ordem', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    expect(segmentos(await grupo('Saúde'))).toEqual(SEGMENTOS_SAUDE);
  });

  it('abre em Água: só Água tem aria-pressed="true" e a tela Água aparece', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    const g = await grupo('Saúde');
    expect(pressionados(g)).toEqual(['Água']);
    expect(
      within(g)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-pressed')),
    ).toEqual(['true', 'false', 'false']);
    expect(await titulo('Água')).toBeTruthy();
  });

  it('escolher Alimentação troca o conteúdo para a tela Alimentação', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    await escolher('Saúde', 'Alimentação');

    expect(await titulo('Alimentação')).toBeTruthy();
    expect(pressionados(await grupo('Saúde'))).toEqual(['Alimentação']);
    await waitFor(() => expect(titulosNoMain()).not.toContain('Água'), ESPERA);
  });

  it('escolher Remédios troca o conteúdo para a tela Remédios', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    await escolher('Saúde', 'Remédios');

    expect(await titulo('Remédios')).toBeTruthy();
    expect(pressionados(await grupo('Saúde'))).toEqual(['Remédios']);
  });

  it('há um único <h1> no main em cada segmento (o hub não acrescenta título próprio)', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    for (const seg of SEGMENTOS_SAUDE) {
      await escolher('Saúde', seg);
      await titulo(seg);
      expect(titulosNoMain()).toEqual([seg]);
    }
  });

  it('teclado: os segmentos são botões focáveis e, após a troca, o foco continua no escolhido', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');

    const g = await grupo('Saúde');
    for (const b of within(g).getAllByRole('button') as HTMLButtonElement[]) {
      expect(b.getAttribute('type')).toBe('button');
      expect(b.disabled).toBe(false);
      expect(b.getAttribute('tabindex')).not.toBe('-1');
    }
    const alvo = within(g).getByRole('button', { name: 'Remédios' });
    alvo.focus();
    fireEvent.click(alvo); // o que Enter/Espaço geram num botão nativo

    await titulo('Remédios');
    const ativo = document.activeElement as HTMLElement | null;
    expect(ativo?.textContent?.trim()).toBe('Remédios');
    expect(ativo?.getAttribute('aria-pressed')).toBe('true');
  });
});

// ---------------------------------------------------------------------------
// Perfil
// ---------------------------------------------------------------------------

describe('App (corte 2) — Perfil com Nível · Ciclo · Balanço · Ajustes', () => {
  it('sem módulos opcionais ligados mostra só Nível · Ajustes, abrindo em Nível', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');

    await esperarSegmentosDePerfil(['Nível', 'Ajustes']);
    expect(pressionados(await grupo('Perfil'))).toEqual(['Nível']);
    expect(await titulo('Nível')).toBeTruthy();
  });

  it('com o Ciclo ligado mostra Nível · Ciclo · Ajustes', async () => {
    await data.cycle.enable(AGORA);
    render(<App data={data} />);
    await abrirAba('Perfil');

    await esperarSegmentosDePerfil(['Nível', 'Ciclo', 'Ajustes']);
  });

  it('com o Balanço ligado mostra Nível · Balanço · Ajustes', async () => {
    await data.energy.enable(AGORA);
    render(<App data={data} />);
    await abrirAba('Perfil');

    await esperarSegmentosDePerfil(['Nível', 'Balanço', 'Ajustes']);
  });

  it('com os dois ligados mostra Nível · Ciclo · Balanço · Ajustes e cada um abre a própria tela', async () => {
    await data.cycle.enable(AGORA);
    await data.energy.enable(AGORA);
    render(<App data={data} />);
    await abrirAba('Perfil');
    await esperarSegmentosDePerfil(['Nível', 'Ciclo', 'Balanço', 'Ajustes']);

    for (const seg of ['Ciclo', 'Balanço', 'Ajustes', 'Nível']) {
      await escolher('Perfil', seg);
      expect(await titulo(seg)).toBeTruthy();
      expect(titulosNoMain()).toEqual([seg]);
    }
  });

  it('ligar o Ciclo em Ajustes faz o segmento Ciclo aparecer na hora, sem sair de Ajustes', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');
    await escolher('Perfil', 'Ajustes');
    await titulo('Ajustes');

    fireEvent.click(await screen.findByRole('button', { name: 'Ligar Ciclo' }, ESPERA));
    const dialogo = await screen.findByRole('dialog', {}, ESPERA);
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Aceitar e ligar' }));

    await esperarSegmentosDePerfil(['Nível', 'Ciclo', 'Ajustes']);
    expect(pressionados(await grupo('Perfil'))).toEqual(['Ajustes']);
    // Ajustes não foi remontado nem recarregado: a mensagem da ação continua na tela.
    expect(await screen.findByText('Ciclo ligado.', {}, ESPERA)).toBeTruthy();
    expect(titulosNoMain()).toEqual(['Ajustes']);
  });

  it('ligar o Balanço em Ajustes faz o segmento Balanço aparecer na hora', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');
    await escolher('Perfil', 'Ajustes');

    fireEvent.click(await screen.findByRole('button', { name: 'Ligar Balanço' }, ESPERA));
    const dialogo = await screen.findByRole('dialog', {}, ESPERA);
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Aceitar e ligar' }));

    await esperarSegmentosDePerfil(['Nível', 'Balanço', 'Ajustes']);
    expect(await screen.findByText('Balanço ligado.', {}, ESPERA)).toBeTruthy();
  });

  it('desligar o Balanço em Ajustes tira o segmento Balanço na hora, sem sair de Ajustes', async () => {
    await data.energy.enable(AGORA);
    render(<App data={data} />);
    await abrirAba('Perfil');
    await esperarSegmentosDePerfil(['Nível', 'Balanço', 'Ajustes']);
    await escolher('Perfil', 'Ajustes');

    fireEvent.click(await screen.findByRole('button', { name: 'Desligar Balanço' }, ESPERA));

    await esperarSegmentosDePerfil(['Nível', 'Ajustes']);
    expect(pressionados(await grupo('Perfil'))).toEqual(['Ajustes']);
    expect(await screen.findByText(/balanço desligado/i, {}, ESPERA)).toBeTruthy();
  });

  it('cancelar o consentimento não acrescenta segmento', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');
    await escolher('Perfil', 'Ajustes');

    fireEvent.click(await screen.findByRole('button', { name: 'Ligar Ciclo' }, ESPERA));
    const dialogo = await screen.findByRole('dialog', {}, ESPERA);
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), ESPERA);
    expect(segmentos(await grupo('Perfil'))).toEqual(['Nível', 'Ajustes']);
  });

  it('relê os módulos ao abrir a aba: ligado por fora enquanto se estava em outra aba, aparece ao voltar', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');
    await esperarSegmentosDePerfil(['Nível', 'Ajustes']);

    await abrirAba('Hoje');
    await data.cycle.enable(AGORA);
    await abrirAba('Perfil');

    await esperarSegmentosDePerfil(['Nível', 'Ciclo', 'Ajustes']);
  });

  it('se o segmento escolhido some (módulo desligado), o Perfil volta para Nível', async () => {
    await data.cycle.enable(AGORA);
    render(<App data={data} />);
    await abrirAba('Perfil');
    await esperarSegmentosDePerfil(['Nível', 'Ciclo', 'Ajustes']);
    await escolher('Perfil', 'Ciclo');
    await titulo('Ciclo');

    await abrirAba('Hoje');
    await data.cycle.disable();
    await abrirAba('Perfil');

    await esperarSegmentosDePerfil(['Nível', 'Ajustes']);
    expect(pressionados(await grupo('Perfil'))).toEqual(['Nível']);
    expect(await titulo('Nível')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Atalhos do Hoje
// ---------------------------------------------------------------------------

describe('App (corte 2) — atalhos do Hoje', () => {
  it('"Abrir Foco" com um Foco em andamento leva à aba Foco', async () => {
    const plano = await data.focus.savePlan(
      { name: 'Leitura', targetDurationSeconds: 3600, weekdays: [1, 3, 5] },
      '2026-12-16T12:00:00.000Z',
    );
    await data.focus.start(plano.id, '2026-12-16T14:50:00.000Z', FUSO);
    render(<App data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir Foco' }, ESPERA));

    const nav = await barraDeAbas();
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: 'Foco' }).getAttribute('aria-current')).toBe('page');
    }, ESPERA);
    expect(within(nav).getByRole('button', { name: 'Hoje' }).getAttribute('aria-current')).toBeNull();
    expect(await titulo('Foco')).toBeTruthy();
  });

  it('"Abrir treino" continua levando à aba Treino e mostra a tela Treino', async () => {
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

    fireEvent.click(await screen.findByRole('button', { name: /abrir treino/i }, ESPERA));

    const nav = await barraDeAbas();
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: 'Treino' }).getAttribute('aria-current')).toBe('page');
    }, ESPERA);
    expect(await titulo('Treino')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Segmento lembrado (decisão do T-115)
// ---------------------------------------------------------------------------

describe('App (corte 2) — o segmento escolhido se mantém ao sair e voltar para a aba', () => {
  it('Saúde: Remédios → Hoje → Saúde volta em Remédios', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');
    await escolher('Saúde', 'Remédios');
    await titulo('Remédios');

    await abrirAba('Hoje');
    await titulo('Hoje');
    await abrirAba('Saúde');

    expect(await titulo('Remédios')).toBeTruthy();
    expect(pressionados(await grupo('Saúde'))).toEqual(['Remédios']);
  });

  it('Perfil: Ajustes → Treino → Perfil volta em Ajustes', async () => {
    render(<App data={data} />);
    await abrirAba('Perfil');
    await escolher('Perfil', 'Ajustes');
    await titulo('Ajustes');

    await abrirAba('Treino');
    await titulo('Treino');
    await abrirAba('Perfil');

    expect(await titulo('Ajustes')).toBeTruthy();
    expect(pressionados(await grupo('Perfil'))).toEqual(['Ajustes']);
  });

  it('cada hub lembra o seu: Saúde em Alimentação não muda o Perfil, que segue em Nível', async () => {
    render(<App data={data} />);
    await abrirAba('Saúde');
    await escolher('Saúde', 'Alimentação');

    await abrirAba('Perfil');

    expect(pressionados(await grupo('Perfil'))).toEqual(['Nível']);
    await abrirAba('Saúde');
    expect(pressionados(await grupo('Saúde'))).toEqual(['Alimentação']);
  });

  it('não é gravado: abrir o app de novo começa em Água', async () => {
    const primeiro = render(<App data={data} />);
    await abrirAba('Saúde');
    await escolher('Saúde', 'Remédios');
    primeiro.unmount();

    render(<App data={data} />);
    await abrirAba('Saúde');

    expect(pressionados(await grupo('Saúde'))).toEqual(['Água']);
    expect(await titulo('Água')).toBeTruthy();
  });
});
