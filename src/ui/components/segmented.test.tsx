// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Segmented, type Segment } from './segmented';

/**
 * Contrato do controle segmentado (T-115 / D12), fixado por estes testes:
 * - Raiz `role="group"` com `aria-label` = prop `label`.
 * - Um `<button type="button">` por segmento, na ordem recebida, com o texto = `label` do segmento.
 * - `aria-pressed="true"` só no segmento de `value`; os demais têm `aria-pressed="false"` (explícito).
 * - Clicar num segmento chama `onChange(id)` uma vez. Quem guarda o estado é o pai (componente controlado).
 * - Cada botão tem a classe `segmented__option`, e o CSS (src/ui/styles.css ou
 *   src/ui/components/segmented.css) declara para ela `min-height` e `min-width` ≥ 44px.
 * - Teclado: são botões nativos, focáveis na ordem do DOM (sem `tabindex="-1"`, sem `disabled`).
 *   Tab chega em cada um e Enter/Espaço ativam pelo comportamento nativo do botão (que gera `click`).
 *   O happy-dom não sintetiza o `click` a partir do teclado; por isso o teste foca o botão e dispara
 *   o `click`, que é o que o navegador faz ao receber Enter/Espaço.
 */

type Secao = 'agua' | 'alimentacao' | 'remedios';
const SEGMENTOS: ReadonlyArray<Segment<Secao>> = [
  { id: 'agua', label: 'Água' },
  { id: 'alimentacao', label: 'Alimentação' },
  { id: 'remedios', label: 'Remédios' },
];

afterEach(() => {
  cleanup();
});

function grupo(): HTMLElement {
  return screen.getByRole('group', { name: 'Saúde' });
}

function botoes(): HTMLButtonElement[] {
  return within(grupo()).getAllByRole('button') as HTMLButtonElement[];
}

describe('Segmented — estrutura acessível', () => {
  it('é um grupo rotulado com um botão por segmento, na ordem recebida', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);

    expect(botoes().map((b) => b.textContent?.trim())).toEqual(['Água', 'Alimentação', 'Remédios']);
  });

  it('cada segmento é um <button type="button">', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);

    const lista = botoes();
    expect(lista).toHaveLength(3);
    for (const b of lista) {
      expect(b.tagName).toBe('BUTTON');
      expect(b.getAttribute('type')).toBe('button');
    }
  });

  it('só o segmento atual tem aria-pressed="true"; os outros têm aria-pressed="false"', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="alimentacao" onChange={() => {}} />);

    expect(botoes().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
  });

  it('o botão pressionado acompanha a prop value quando o pai troca o valor', () => {
    const { rerender } = render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);
    expect(botoes().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);

    rerender(<Segmented label="Saúde" segments={SEGMENTOS} value="remedios" onChange={() => {}} />);

    expect(botoes().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  });

  it('renderiza só os segmentos recebidos (lista menor, como no Perfil sem módulos opcionais)', () => {
    const dois: ReadonlyArray<Segment<'nivel' | 'ajustes'>> = [
      { id: 'nivel', label: 'Nível' },
      { id: 'ajustes', label: 'Ajustes' },
    ];
    render(<Segmented label="Perfil" segments={dois} value="nivel" onChange={() => {}} />);

    const lista = within(screen.getByRole('group', { name: 'Perfil' })).getAllByRole('button');
    expect(lista.map((b) => b.textContent?.trim())).toEqual(['Nível', 'Ajustes']);
  });
});

describe('Segmented — interação', () => {
  it('clicar num segmento chama onChange com o id dele, uma vez', () => {
    const onChange = vi.fn();
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={onChange} />);

    fireEvent.click(within(grupo()).getByRole('button', { name: 'Remédios' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('remedios');
  });

  it('é controlado: clicar não muda aria-pressed sozinho se o pai não trocar value', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);

    fireEvent.click(within(grupo()).getByRole('button', { name: 'Alimentação' }));

    expect(within(grupo()).getByRole('button', { name: 'Água' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(grupo()).getByRole('button', { name: 'Alimentação' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('Segmented — teclado', () => {
  it('todos os segmentos entram na ordem do Tab (sem tabindex="-1" e sem disabled)', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);

    const lista = botoes();
    expect(lista).toHaveLength(3);
    for (const b of lista) {
      expect(b.disabled).toBe(false);
      expect(b.getAttribute('tabindex')).not.toBe('-1');
      b.focus();
      expect(document.activeElement).toBe(b);
    }
  });

  it('com o foco num segmento, a ativação (Enter/Espaço → click nativo) chama onChange com ele', () => {
    const onChange = vi.fn();
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={onChange} />);

    const alvo = within(grupo()).getByRole('button', { name: 'Alimentação' });
    alvo.focus();
    fireEvent.click(document.activeElement as HTMLElement);

    expect(onChange).toHaveBeenCalledWith('alimentacao');
  });
});

describe('Segmented — alvos de toque de 44 px', () => {
  function cssDoSegmented(): string {
    const arquivos = ['src/ui/styles.css', 'src/ui/components/segmented.css'].map((p) => join(process.cwd(), p));
    return arquivos.filter((p) => existsSync(p)).map((p) => readFileSync(p, 'utf8')).join('\n');
  }

  /** Declarações de todas as regras cujo seletor menciona `.segmented__option`. */
  function declaracoes(css: string): string {
    const regras = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)];
    return regras
      .filter((r) => (r[1] ?? '').includes('.segmented__option'))
      .map((r) => r[2] ?? '')
      .join(';');
  }

  function maiorPx(decl: string, prop: 'min-height' | 'min-width'): number {
    const valores = [...decl.matchAll(new RegExp(`${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`, 'g'))].map((m) =>
      Number(m[1]),
    );
    return valores.length ? Math.max(...valores) : 0;
  }

  it('cada segmento tem a classe segmented__option', () => {
    render(<Segmented label="Saúde" segments={SEGMENTOS} value="agua" onChange={() => {}} />);

    for (const b of botoes()) expect(b.classList.contains('segmented__option')).toBe(true);
  });

  it('o CSS declara min-height e min-width de pelo menos 44px para .segmented__option', () => {
    const decl = declaracoes(cssDoSegmented());

    expect(maiorPx(decl, 'min-height')).toBeGreaterThanOrEqual(44);
    expect(maiorPx(decl, 'min-width')).toBeGreaterThanOrEqual(44);
  });
});
