import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { deviceTimeZone } from '../../domain/time';
import { ADULT_NOTICE_VERSION, ProfileRepository } from './profile-repo';

const AGORA = '2026-12-16T11:00:00.000Z';
const CAMPOS_PERMITIDOS = [
  'id',
  'adultConfirmedAt',
  'adultNoticeVersion',
  'timeZoneId',
  'showReminderDetails',
  'lastIcsExportFingerprint',
  'lastBackupAtUtc',
];

let db: RotinaDB;
let repo: ProfileRepository;

beforeEach(() => {
  db = new RotinaDB(`teste-perfil-${crypto.randomUUID()}`);
  repo = new ProfileRepository(db);
});

afterEach(async () => {
  await db.delete();
});

describe('ProfileRepository', () => {
  it('get devolve undefined antes da confirmação 18+', async () => {
    expect(await repo.get()).toBeUndefined();
  });

  it('confirmAdult grava o instante da confirmação e a versão atual do texto', async () => {
    await repo.confirmAdult(AGORA);

    const perfil = await repo.get();
    expect(perfil?.adultConfirmedAt).toBe(AGORA);
    expect(perfil?.adultNoticeVersion).toBe(ADULT_NOTICE_VERSION);
  });

  it('confirmAdult aceita uma versão de texto explícita', async () => {
    await repo.confirmAdult(AGORA, 'v-teste');

    expect((await repo.get())?.adultNoticeVersion).toBe('v-teste');
  });

  it('confirmAdult grava o fuso do aparelho e detalhes de lembrete desligados por padrão', async () => {
    const perfil = await repo.confirmAdult(AGORA);

    expect(perfil.timeZoneId).toBe(deviceTimeZone());
    expect(perfil.showReminderDetails).toBe(false);
  });

  it('o registro gravado não tem data de nascimento nem nenhum outro dado etário', async () => {
    await repo.confirmAdult(AGORA);

    const cru = await db.table('profile').get('singleton');
    const campos = Object.keys(cru as object);
    expect(campos.every((c) => CAMPOS_PERMITIDOS.includes(c))).toBe(true);
    expect(campos.some((c) => /birth|nasc|idade|age\b|dob/i.test(c))).toBe(false);
  });

  it('existe um único perfil mesmo confirmando duas vezes', async () => {
    await repo.confirmAdult(AGORA);
    await repo.confirmAdult('2026-12-17T11:00:00.000Z');

    expect(await db.profile.count()).toBe(1);
  });

  it('update altera preferências sem mexer na confirmação 18+', async () => {
    await repo.confirmAdult(AGORA);

    await repo.update({ showReminderDetails: true, timeZoneId: 'Europe/Lisbon' });

    const perfil = await repo.get();
    expect(perfil?.showReminderDetails).toBe(true);
    expect(perfil?.timeZoneId).toBe('Europe/Lisbon');
    expect(perfil?.adultConfirmedAt).toBe(AGORA);
    expect(perfil?.adultNoticeVersion).toBe(ADULT_NOTICE_VERSION);
  });
});
