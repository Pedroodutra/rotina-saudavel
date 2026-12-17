// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startRest } from '../../domain/training/rest';
import { RestTimer, type RestTimerControls } from './rest-timer';

/** Revisão 4: "Quanto tempo descansar?" só no descanso da 1ª série; depois, "Mudar o descanso". */

afterEach(() => cleanup());

function controles(): RestTimerControls {
  return { onPause: vi.fn(), onResume: vi.fn(), onAdd: vi.fn(), onRestart: vi.fn() };
}

const RELOGIO = startRest(new Date().toISOString(), 90);

describe('RestTimer: rótulo do valor', () => {
  it('1ª série da sessão: "Quanto tempo descansar? (segundos)"', () => {
    render(<RestTimer clock={RELOGIO} controls={controles()} firstOfSession />);
    expect(screen.getByLabelText('Quanto tempo descansar? (segundos)')).toBeTruthy();
  });

  it('séries seguintes: "Mudar o descanso (segundos)"', () => {
    render(<RestTimer clock={RELOGIO} controls={controles()} firstOfSession={false} />);
    expect(screen.getByLabelText('Mudar o descanso (segundos)')).toBeTruthy();
    expect(screen.queryByLabelText(/quanto tempo descansar/i)).toBeNull();
  });
});
