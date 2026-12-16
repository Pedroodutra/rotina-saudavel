// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { backupReminder, SettingsScreen } from './settings';

const AGORA = Date.parse('2026-12-16T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

describe('backupReminder (T-013)', () => {
  it('sem backup, sugere salvar um', () => {
    expect(backupReminder(undefined, AGORA)).toMatch(/salvar um backup/i);
  });

  it('backup com mais de 30 dias avisa que faz tempo', () => {
    expect(backupReminder(new Date(AGORA - 31 * DIA).toISOString(), AGORA)).toMatch(/faz tempo que você não salva um backup/i);
  });

  it('backup de exatamente 30 dias ou mais recente não avisa', () => {
    expect(backupReminder(new Date(AGORA - 30 * DIA).toISOString(), AGORA)).toBeNull();
    expect(backupReminder(new Date(AGORA - DIA).toISOString(), AGORA)).toBeNull();
  });

  it('data ilegível é tratada como backup antigo', () => {
    expect(backupReminder('não é data', AGORA)).toMatch(/faz tempo/i);
  });
});

describe('SettingsScreen — lembrete de backup (T-013)', () => {
  let db: RotinaDB;
  let data: DataLayer;

  beforeEach(async () => {
    db = new RotinaDB(`teste-ajustes-review-${crypto.randomUUID()}`);
    data = createDataLayer(db);
    await data.cipher.init();
    await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  });

  afterEach(async () => {
    cleanup();
    await db.delete();
  });

  it('mostra o aviso quando o último backup tem mais de 30 dias', async () => {
    await data.profile.update({ lastBackupAtUtc: new Date(Date.now() - 45 * DIA).toISOString() });
    render(<SettingsScreen data={data} platform="other" />);
    expect(await screen.findByText(/faz tempo que você não salva um backup/i)).toBeTruthy();
  });

  it('não mostra o aviso com backup recente', async () => {
    await data.profile.update({ lastBackupAtUtc: new Date(Date.now() - 2 * DIA).toISOString() });
    render(<SettingsScreen data={data} platform="other" />);
    await screen.findByText(/último backup/i);
    expect(screen.queryByText(/faz tempo que você não salva/i)).toBeNull();
    expect(screen.queryByText(/que tal salvar um backup/i)).toBeNull();
  });

  it('sem nenhum backup, mostra a sugestão', async () => {
    render(<SettingsScreen data={data} platform="other" />);
    expect(await screen.findByText(/que tal salvar um backup/i)).toBeTruthy();
  });
});
