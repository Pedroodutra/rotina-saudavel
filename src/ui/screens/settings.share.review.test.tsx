// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { RotinaDB } from '../../data/db';
import { createDataLayer, type DataLayer } from '../../data';
import { SettingsScreen } from './settings';

describe('Ajustes — Compartilhar do backup quando o toque expira (iPhone)', () => {
  let db: RotinaDB;
  let data: DataLayer;

  beforeEach(async () => {
    db = new RotinaDB(`teste-share-${crypto.randomUUID()}`);
    data = createDataLayer(db);
    await data.cipher.init();
    await data.profile.confirmAdult(new Date().toISOString());
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    db.close();
    await db.delete();
  });

  it('mostra "Compartilhar backup" e só grava o backup depois do segundo toque', { timeout: 30_000 }, async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('gesto expirado', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    vi.stubGlobal('navigator', { ...navigator, canShare: () => true, share, userAgent: navigator.userAgent });
    const createUrl = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl }));

    render(<SettingsScreen data={data} />);
    fireEvent.input(await screen.findByLabelText('Senha do backup'), { target: { value: 'senha-forte-1' } });
    fireEvent.input(screen.getByLabelText('Repita a senha'), { target: { value: 'senha-forte-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Exportar backup' }));

    const botao = await screen.findByRole('button', { name: 'Compartilhar backup' }, { timeout: 20_000 });
    expect(createUrl).not.toHaveBeenCalled();
    expect((await data.profile.get())?.lastBackupAtUtc).toBeUndefined();

    fireEvent.click(botao);
    await waitFor(async () => expect((await data.profile.get())?.lastBackupAtUtc).toBeDefined());
    expect(share).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Compartilhar backup' })).toBeNull();
  });
});
