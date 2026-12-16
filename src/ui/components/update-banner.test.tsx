// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from './update-banner';

afterEach(() => {
  cleanup();
});

describe('UpdateBanner (H1)', () => {
  it('avisa que há nova versão disponível', () => {
    render(<UpdateBanner onApply={vi.fn()} />);

    expect(screen.getByText(/nova versão disponível/i)).toBeTruthy();
  });

  it('oferece um botão "Atualizar" para aplicar a nova versão', () => {
    render(<UpdateBanner onApply={vi.fn()} />);

    const botao = screen.getByRole('button', { name: /atualizar/i });
    expect(botao.getAttribute('type')).toBe('button');
  });

  it('não aplica a atualização sozinho ao aparecer', () => {
    const onApply = vi.fn();
    render(<UpdateBanner onApply={onApply} />);

    expect(onApply).not.toHaveBeenCalled();
  });

  it('aplica a atualização exatamente uma vez ao tocar em "Atualizar"', () => {
    const onApply = vi.fn();
    render(<UpdateBanner onApply={onApply} />);

    fireEvent.click(screen.getByRole('button', { name: /atualizar/i }));

    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it('é anunciado a leitores de tela como região de status', () => {
    render(<UpdateBanner onApply={vi.fn()} />);

    expect(screen.getByRole('status').textContent).toMatch(/nova versão disponível/i);
  });
});
