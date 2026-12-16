// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { TrendChart, type TrendSeries } from './trend-chart';

/**
 * Contrato do TrendChart (T-113, H15):
 * - <figure> com nome acessível = `title` (role "figure").
 * - Dentro dele um <svg role="img"> com nome acessível que contém o `title`.
 * - Cada série vira um traço com `data-series="<id>"`; uma série com min/max
 *   desenha também a faixa com `data-band="<id>"`.
 * - Tabela equivalente: <table> com <caption> = `title`; 1ª coluna "Dia";
 *   uma coluna por série com o cabeçalho "<nome> (<unidade>)"; uma linha no
 *   <tbody> por rótulo do eixo X. Valor sem registro = "—"; faixa = "min–max".
 *   Números no formato pt-BR (vírgula decimal).
 * - Sem cores/classes de "bom/ruim" e nenhum "NaN" no SVG.
 */

afterEach(() => {
  cleanup();
});

const ROTULOS_7 = ['10/12', '11/12', '12/12', '13/12', '14/12', '15/12', '16/12'];

function serie7(): TrendSeries[] {
  return [
    {
      id: 'intake',
      name: 'Ingestão informada',
      unit: 'kcal',
      points: ROTULOS_7.map((label, i) => (i === 2 ? { label } : { label, value: 2000 + i * 10 })),
    },
    {
      id: 'expenditure',
      name: 'Gasto estimado',
      unit: 'kcal',
      points: ROTULOS_7.map((label) => ({ label, min: 1900, max: 2300 })),
    },
    {
      id: 'weight',
      name: 'Peso',
      unit: 'kg',
      points: ROTULOS_7.map((label, i) => (i === 6 ? { label, value: 72.5 } : { label })),
    },
  ];
}

function figura(): HTMLElement {
  return screen.getByRole('figure', { name: /histórico de 7 dias/i });
}

function linhasDoCorpo(tabela: HTMLElement): HTMLElement[] {
  const corpo = tabela.querySelector('tbody');
  if (!corpo) throw new Error('tabela sem <tbody>');
  return within(corpo as HTMLElement).getAllByRole('row');
}

describe('TrendChart — gráfico em SVG', () => {
  it('é uma figura com o título como nome acessível', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    expect(figura().tagName.toLowerCase()).toBe('figure');
    expect(figura().querySelector('svg')).not.toBeNull();
  });

  it('desenha um <svg role="img"> com nome que contém o título', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const svg = within(figura()).getByRole('img', { name: /histórico de 7 dias/i });
    expect(svg.tagName.toLowerCase()).toBe('svg');
  });

  it('desenha um traço por série (ingestão, gasto e peso)', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const svg = within(figura()).getByRole('img');
    expect(svg.querySelector('[data-series="intake"]')).not.toBeNull();
    expect(svg.querySelector('[data-series="weight"]')).not.toBeNull();
    expect(svg.querySelector('[data-series="expenditure"], [data-band="expenditure"]')).not.toBeNull();
  });

  it('desenha o gasto como FAIXA (min–max), não só como linha', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const svg = within(figura()).getByRole('img');
    expect(svg.querySelector('[data-band="expenditure"]')).not.toBeNull();
    expect(svg.querySelector('[data-band="intake"]')).toBeNull();
  });

  it('mostra a legenda com o nome de cada série', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const f = figura();
    expect(within(f).getAllByText(/ingestão informada/i).length).toBeGreaterThan(0);
    expect(within(f).getAllByText(/gasto estimado/i).length).toBeGreaterThan(0);
    expect(within(f).getAllByText(/^peso/i).length).toBeGreaterThan(0);
  });

  it('não gera "NaN" quando há dias sem valor', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    expect(figura().querySelector('svg')).not.toBeNull();
    expect(figura().innerHTML).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('não quebra nem gera "NaN" com uma série toda vazia', () => {
    const vazia: TrendSeries[] = [
      { id: 'weight', name: 'Peso', unit: 'kg', points: ROTULOS_7.map((label) => ({ label })) },
    ];
    render(<TrendChart title="Histórico de 7 dias" series={vazia} />);
    expect(figura().innerHTML).not.toMatch(/NaN|undefined|Infinity/);
    const tabela = within(figura()).getByRole('table', { name: /histórico de 7 dias/i });
    expect(linhasDoCorpo(tabela)).toHaveLength(7);
  });

  it('não usa cor nem classe de "bom/ruim"', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    expect(figura().querySelector('svg')).not.toBeNull();
    const html = figura().outerHTML;
    expect(html).not.toMatch(/\b(good|bad|bom|ruim|success|danger|positive|negative|warning)\b/i);
    expect(html).not.toMatch(/\b(red|green)\b|#f00\b|#0f0\b/i);
  });
});

describe('TrendChart — tabela equivalente acessível', () => {
  it('tem uma tabela com o título como legenda (caption)', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const tabela = within(figura()).getByRole('table', { name: /histórico de 7 dias/i });
    expect(tabela.querySelector('caption')?.textContent).toMatch(/histórico de 7 dias/i);
  });

  it('cabeçalhos: "Dia" e uma coluna por série com a unidade', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const tabela = within(figura()).getByRole('table');
    const cabecalhos = within(tabela)
      .getAllByRole('columnheader')
      .map((c) => c.textContent?.trim() ?? '');
    expect(cabecalhos[0]).toMatch(/^dia$/i);
    expect(cabecalhos).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/ingestão informada \(kcal\)/i),
        expect.stringMatching(/gasto estimado \(kcal\)/i),
        expect.stringMatching(/peso \(kg\)/i),
      ]),
    );
  });

  it('uma linha por dia (7), na ordem do eixo X', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const linhas = linhasDoCorpo(within(figura()).getByRole('table'));
    expect(linhas).toHaveLength(7);
    linhas.forEach((linha, i) => {
      expect(linha.textContent).toContain(ROTULOS_7[i]);
    });
  });

  it('30 pontos geram 30 linhas', () => {
    const rotulos = Array.from({ length: 30 }, (_, i) => `d${i + 1}`);
    const series: TrendSeries[] = [
      { id: 'intake', name: 'Ingestão informada', unit: 'kcal', points: rotulos.map((label) => ({ label, value: 1800 })) },
    ];
    render(<TrendChart title="Histórico de 30 dias" series={series} />);
    const tabela = screen.getByRole('table', { name: /histórico de 30 dias/i });
    expect(linhasDoCorpo(tabela)).toHaveLength(30);
  });

  it('valores no formato pt-BR, faixa como "min–max" e "—" sem registro', () => {
    render(<TrendChart title="Histórico de 7 dias" series={serie7()} />);
    const linhas = linhasDoCorpo(within(figura()).getByRole('table'));
    const hoje = linhas[6] as HTMLElement;
    expect(hoje.textContent).toMatch(/2\.?060/);
    expect(hoje.textContent).toMatch(/1\.?900\s*[–-]\s*2\.?300/);
    expect(hoje.textContent).toContain('72,5');
    // 12/12 (índice 2): ingestão ausente e peso ausente
    const semRegistro = linhas[2] as HTMLElement;
    expect(semRegistro.textContent).toContain('—');
    expect(semRegistro.textContent).not.toMatch(/2\.?020/);
  });
});
