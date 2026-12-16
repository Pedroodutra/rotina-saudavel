import { describe, expect, it } from 'vitest';
import type { TimeZoneId } from './types';
import { deviceTimeZone, localToUtc, utcToLocalDate } from './time';

const SAO_PAULO: TimeZoneId = 'America/Sao_Paulo';
const NOVA_YORK: TimeZoneId = 'America/New_York';

/** Compara instantes sem depender de milissegundos no texto. */
/** Exige erro de validação de verdade, não o "não implementado" do andaime. */
function esperaErroDeValidacao(acao: () => unknown): void {
  let erro: unknown;
  try {
    acao();
  } catch (e) {
    erro = e;
  }
  expect(erro).toBeInstanceOf(Error);
  expect((erro as Error).message).not.toMatch(/não implementado/);
}

function instante(utc: string): number {
  return new Date(utc).getTime();
}

describe('localToUtc', () => {
  it('converte 08:00 em São Paulo (UTC−3, sem horário de verão) para 11:00Z', () => {
    const { utc, resolvedLocalTime } = localToUtc('2026-12-16', '08:00', SAO_PAULO);
    expect(instante(utc)).toBe(instante('2026-12-16T11:00:00.000Z'));
    expect(resolvedLocalTime).toBe('08:00');
  });

  it('devolve o instante no formato ISO-8601 UTC terminado em Z', () => {
    const { utc } = localToUtc('2026-12-16', '08:00', SAO_PAULO);
    expect(utc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
    expect(new Date(utc).toISOString()).toBe('2026-12-16T11:00:00.000Z');
  });

  it('converte 22:00 em São Paulo para o dia UTC seguinte (01:00Z)', () => {
    const { utc } = localToUtc('2026-12-16', '22:00', SAO_PAULO);
    expect(instante(utc)).toBe(instante('2026-12-17T01:00:00.000Z'));
  });

  it('converte 00:00 e 23:59 nos limites do dia local', () => {
    expect(instante(localToUtc('2026-12-16', '00:00', SAO_PAULO).utc)).toBe(instante('2026-12-16T03:00:00.000Z'));
    expect(instante(localToUtc('2026-12-16', '23:59', SAO_PAULO).utc)).toBe(instante('2026-12-17T02:59:00.000Z'));
  });

  it('usa o deslocamento de inverno (EST, UTC−5) em Nova York em janeiro', () => {
    const { utc, resolvedLocalTime } = localToUtc('2026-01-15', '08:00', NOVA_YORK);
    expect(instante(utc)).toBe(instante('2026-01-15T13:00:00.000Z'));
    expect(resolvedLocalTime).toBe('08:00');
  });

  it('usa o deslocamento de verão (EDT, UTC−4) em Nova York em julho', () => {
    const { utc } = localToUtc('2026-07-15', '08:00', NOVA_YORK);
    expect(instante(utc)).toBe(instante('2026-07-15T12:00:00.000Z'));
  });

  describe('horário inexistente (Nova York, 2026-03-08: 02:00 pula para 03:00)', () => {
    it('move 02:30 para o primeiro minuto válido posterior, 03:00 EDT (07:00Z)', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-03-08', '02:30', NOVA_YORK);
      expect(resolvedLocalTime).toBe('03:00');
      expect(instante(utc)).toBe(instante('2026-03-08T07:00:00.000Z'));
    });

    it('move 02:00 (primeiro minuto do buraco) para 03:00', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-03-08', '02:00', NOVA_YORK);
      expect(resolvedLocalTime).toBe('03:00');
      expect(instante(utc)).toBe(instante('2026-03-08T07:00:00.000Z'));
    });

    it('move 02:59 (último minuto do buraco) para 03:00', () => {
      const { resolvedLocalTime } = localToUtc('2026-03-08', '02:59', NOVA_YORK);
      expect(resolvedLocalTime).toBe('03:00');
    });

    it('mantém 01:59 (antes do buraco) em EST: 06:59Z', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-03-08', '01:59', NOVA_YORK);
      expect(resolvedLocalTime).toBe('01:59');
      expect(instante(utc)).toBe(instante('2026-03-08T06:59:00.000Z'));
    });

    it('mantém 03:00 (depois do buraco) em EDT: 07:00Z', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-03-08', '03:00', NOVA_YORK);
      expect(resolvedLocalTime).toBe('03:00');
      expect(instante(utc)).toBe(instante('2026-03-08T07:00:00.000Z'));
    });

    it('a mesma hora 02:30 existe normalmente no dia seguinte', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-03-09', '02:30', NOVA_YORK);
      expect(resolvedLocalTime).toBe('02:30');
      expect(instante(utc)).toBe(instante('2026-03-09T06:30:00.000Z'));
    });
  });

  describe('horário repetido (Nova York, 2026-11-01: 02:00 volta para 01:00)', () => {
    it('usa a primeira ocorrência de 01:30 (ainda EDT, UTC−4): 05:30Z', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-11-01', '01:30', NOVA_YORK);
      expect(resolvedLocalTime).toBe('01:30');
      expect(instante(utc)).toBe(instante('2026-11-01T05:30:00.000Z'));
    });

    it('usa a primeira ocorrência de 01:00 (EDT): 05:00Z', () => {
      const { utc } = localToUtc('2026-11-01', '01:00', NOVA_YORK);
      expect(instante(utc)).toBe(instante('2026-11-01T05:00:00.000Z'));
    });

    it('usa a primeira ocorrência de 01:59 (EDT): 05:59Z', () => {
      const { utc } = localToUtc('2026-11-01', '01:59', NOVA_YORK);
      expect(instante(utc)).toBe(instante('2026-11-01T05:59:00.000Z'));
    });

    it('02:00 depois da volta já está em EST (UTC−5): 07:00Z', () => {
      const { utc, resolvedLocalTime } = localToUtc('2026-11-01', '02:00', NOVA_YORK);
      expect(resolvedLocalTime).toBe('02:00');
      expect(instante(utc)).toBe(instante('2026-11-01T07:00:00.000Z'));
    });
  });

  it('é a inversa de utcToLocalDate para a data local', () => {
    const { utc } = localToUtc('2026-12-16', '23:30', SAO_PAULO);
    expect(utcToLocalDate(utc, SAO_PAULO)).toBe('2026-12-16');
  });

  it('lança erro para hora local em formato inválido', () => {
    esperaErroDeValidacao(() => localToUtc('2026-12-16', '8:00', SAO_PAULO));
    esperaErroDeValidacao(() => localToUtc('2026-12-16', '24:00', SAO_PAULO));
  });

  it('lança erro para fuso IANA desconhecido', () => {
    esperaErroDeValidacao(() => localToUtc('2026-12-16', '08:00', 'Marte/Olympus'));
  });
});

describe('utcToLocalDate', () => {
  it('devolve o dia local em São Paulo para um instante já no dia UTC seguinte', () => {
    expect(utcToLocalDate('2026-12-17T02:30:00.000Z', SAO_PAULO)).toBe('2026-12-16');
  });

  it('devolve o mesmo dia quando o instante está depois da meia-noite local', () => {
    expect(utcToLocalDate('2026-12-17T03:00:00.000Z', SAO_PAULO)).toBe('2026-12-17');
  });

  it('o mesmo instante cai em dias locais diferentes conforme o fuso', () => {
    const utc = '2026-12-17T04:30:00.000Z';
    expect(utcToLocalDate(utc, SAO_PAULO)).toBe('2026-12-17');
    expect(utcToLocalDate(utc, NOVA_YORK)).toBe('2026-12-16');
  });
});

describe('deviceTimeZone', () => {
  it('devolve um identificador IANA aceito pelo Intl', () => {
    const tz = deviceTimeZone();
    expect(typeof tz).toBe('string');
    expect(tz.length).toBeGreaterThan(0);
    expect(() => new Intl.DateTimeFormat('pt-BR', { timeZone: tz })).not.toThrow();
  });
});
