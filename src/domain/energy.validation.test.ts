import { describe, expect, it } from 'vitest';
import {
  BIRTH_YEAR_MAX,
  BIRTH_YEAR_MIN,
  HEIGHT_CM_MAX,
  HEIGHT_CM_MIN,
  validateEnergyProfile,
  validateWeightLog,
  type EnergyProfile,
  type WeightLog,
} from './energy';

/** Revisão T-109: validadores de perfil e peso usados na importação do backup. */

const PERFIL: EnergyProfile = {
  id: 'e1',
  effectiveFrom: '2026-12-01',
  heightCm: 170,
  birthYear: 1990,
  sex: 'female',
  activityLevel: 'standing_walking',
  trainingIntensity: 'vigorous',
  createdAtUtc: '2026-12-01T10:00:00.000Z',
};

const PESO: WeightLog = {
  id: 'p1',
  weightGrams: 70_000,
  recordedAtUtc: '2026-12-15T09:00:00.000Z',
  localDate: '2026-12-15',
  timeZoneId: 'America/Sao_Paulo',
  createdAtUtc: '2026-12-15T09:00:00.000Z',
};

function perfil(over: Record<string, unknown>): EnergyProfile {
  return { ...PERFIL, ...over } as EnergyProfile;
}

function peso(over: Record<string, unknown>): WeightLog {
  return { ...PESO, ...over } as WeightLog;
}

describe('validateEnergyProfile', () => {
  it('aceita um perfil completo e um só com a intensidade', () => {
    expect(validateEnergyProfile(PERFIL)).toEqual({ ok: true });
    const minimo: EnergyProfile = {
      id: 'e2',
      effectiveFrom: '2026-12-02',
      trainingIntensity: 'light',
      createdAtUtc: '2026-12-02T10:00:00.000Z',
    };
    expect(validateEnergyProfile(minimo)).toEqual({ ok: true });
  });

  it('aceita os limites exatos de altura e ano', () => {
    expect(validateEnergyProfile(perfil({ heightCm: HEIGHT_CM_MIN, birthYear: BIRTH_YEAR_MIN })).ok).toBe(true);
    expect(validateEnergyProfile(perfil({ heightCm: HEIGHT_CM_MAX, birthYear: BIRTH_YEAR_MAX })).ok).toBe(true);
  });

  it.each([
    ['effectiveFrom inválido', { effectiveFrom: '2026-02-30' }],
    ['id vazio', { id: '' }],
    ['createdAtUtc não ISO', { createdAtUtc: 'ontem' }],
    ['altura abaixo do mínimo', { heightCm: HEIGHT_CM_MIN - 1 }],
    ['altura acima do máximo', { heightCm: HEIGHT_CM_MAX + 1 }],
    ['altura NaN', { heightCm: Number.NaN }],
    ['altura texto', { heightCm: '170' }],
    ['ano fracionário', { birthYear: 1990.5 }],
    ['ano fora do intervalo', { birthYear: 1800 }],
    ['sexo desconhecido', { sex: 'other' }],
    ['atividade desconhecida', { activityLevel: 'toString' }],
    ['intensidade ausente', { trainingIntensity: undefined }],
    ['intensidade desconhecida', { trainingIntensity: 'extreme' }],
    ['campo extra', { weightGrams: 70_000 }],
  ])('recusa %s', (_nome, over) => {
    const r = validateEnergyProfile(perfil(over));
    expect(r.ok).toBe(false);
  });
});

describe('validateWeightLog', () => {
  it('aceita um registro válido', () => {
    expect(validateWeightLog(PESO)).toEqual({ ok: true });
  });

  it.each([
    ['id numérico', { id: 1 }],
    ['peso zero', { weightGrams: 0 }],
    ['peso negativo', { weightGrams: -1 }],
    ['peso fracionário', { weightGrams: 70_000.5 }],
    ['peso texto', { weightGrams: '70000' }],
    ['peso infinito', { weightGrams: Number.POSITIVE_INFINITY }],
    ['localDate inválida', { localDate: '2026-12-32' }],
    ['recordedAtUtc não ISO', { recordedAtUtc: '15/12/2026' }],
    ['recordedAtUtc ausente', { recordedAtUtc: undefined }],
    ['fuso vazio', { timeZoneId: '' }],
    ['campo extra', { notes: 'em claro' }],
  ])('recusa %s', (_nome, over) => {
    expect(validateWeightLog(peso(over)).ok).toBe(false);
  });
});
