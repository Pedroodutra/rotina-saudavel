import { describe, expect, it } from 'vitest';
import type { LocalDate } from './types';
import {
  CALIBRATION_WINDOW_DAYS,
  EWMA_ALPHA,
  K_BOUNDS,
  MIN_VALID_DAYS,
  MIN_WEIGH_INS,
  RHO_KCAL_PER_KG,
  calibrate,
  dataNeeds,
  ewma,
  linearSlope,
  type CalibrationDay,
} from './energy-calibration';

const HOJE: LocalDate = '2026-03-31';

/** Data `n` dias antes de HOJE (0 = hoje). */
function diasAtras(n: number, base: LocalDate = HOJE): LocalDate {
  const [y = 0, m = 1, d = 1] = base.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - n));
  return t.toISOString().slice(0, 10);
}

function dia(n: number, extra: Partial<CalibrationDay> = {}): CalibrationDay {
  return { date: diasAtras(n), complete: false, formulaKcal: 2000, ...extra };
}

/**
 * Janela cheia de 28 dias (hoje-27 .. hoje), todos completos com a ingestão
 * dada e fórmula 2.000; pesagem a cada 7 dias (4 pesagens) com peso dado.
 */
function janelaCompleta(
  ingestao: number,
  peso: (n: number) => number = () => 70,
  pesarDia: (n: number) => boolean = (n) => n % 7 === 0,
): CalibrationDay[] {
  const dias: CalibrationDay[] = [];
  for (let n = CALIBRATION_WINDOW_DAYS - 1; n >= 0; n -= 1) {
    dias.push(dia(n, { intakeKcal: ingestao, complete: true, ...(pesarDia(n) ? { weightKg: peso(n) } : {}) }));
  }
  return dias;
}

function semIngestao({ intakeKcal: _omitida, ...resto }: CalibrationDay): CalibrationDay {
  return resto;
}

/**
 * Referência do pipeline D-E2: regressão linear (mínimos quadrados) sobre as
 * pesagens BRUTAS, em kg/dia. A EWMA atrasa a série e atenuaria a inclinação
 * (≈ −0,036 em vez de −0,05 kg/dia em 28 dias), por isso fica só para exibição.
 */
function inclinacaoReferencia(pesagens: { x: number; y: number }[]): number {
  const suav = pesagens.map((p) => p.y);
  const xs = pesagens.map((p) => p.x);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = suav.reduce((a, b) => a + b, 0) / suav.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - mx) * ((suav[i] ?? 0) - my);
    den += (x - mx) ** 2;
  });
  return num / den;
}

describe('constantes', () => {
  it('usa janela de 28 dias, mínimos 14 dias válidos e 4 pesagens, k em 0,7–1,3, ρ 7.700 (5.500–9.500) e alpha 0,1', () => {
    expect(CALIBRATION_WINDOW_DAYS).toBe(28);
    expect(MIN_VALID_DAYS).toBe(14);
    expect(MIN_WEIGH_INS).toBe(4);
    expect(K_BOUNDS).toEqual({ min: 0.7, max: 1.3 });
    expect(RHO_KCAL_PER_KG).toEqual({ point: 7700, min: 5500, max: 9500 });
    expect(EWMA_ALPHA).toBe(0.1);
  });
});

describe('ewma', () => {
  it('o primeiro valor suavizado é o primeiro ponto', () => {
    expect(ewma([72.4, 80, 60])[0]).toBe(72.4);
  });

  it('com alpha padrão 0,1 suaviza [10, 20, 30] em [10, 11, 12,9]', () => {
    const s = ewma([10, 20, 30]);
    expect(s).toHaveLength(3);
    expect(s[0]).toBeCloseTo(10, 10);
    expect(s[1]).toBeCloseTo(11, 10);
    expect(s[2]).toBeCloseTo(12.9, 10);
  });

  it('com alpha 0,5 explícito suaviza [10, 20, 30] em [10, 15, 22,5]', () => {
    const s = ewma([10, 20, 30], 0.5);
    expect(s[0]).toBeCloseTo(10, 10);
    expect(s[1]).toBeCloseTo(15, 10);
    expect(s[2]).toBeCloseTo(22.5, 10);
  });

  it('série constante permanece constante', () => {
    const s = ewma([70, 70, 70, 70]);
    expect(s).toHaveLength(4);
    for (const v of s) expect(v).toBeCloseTo(70, 10);
  });

  it('lista vazia devolve lista vazia', () => {
    expect(ewma([])).toEqual([]);
  });
});

describe('linearSlope', () => {
  it('reta exata y = 2x + 1 tem inclinação 2', () => {
    const pontos = [0, 1, 2, 3, 4].map((x) => ({ x, y: 2 * x + 1 }));
    expect(linearSlope(pontos)).toBeCloseTo(2, 10);
  });

  it('reta decrescente com x irregular (−0,05 kg/dia) tem inclinação −0,05', () => {
    const pontos = [0, 3, 7, 15, 27].map((x) => ({ x, y: 80 - 0.05 * x }));
    expect(linearSlope(pontos)).toBeCloseTo(-0.05, 10);
  });

  it('pontos com ruído usam mínimos quadrados: (0,1),(1,3),(2,2),(3,4) → 0,8', () => {
    expect(linearSlope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 2 }, { x: 3, y: 4 }])).toBeCloseTo(0.8, 10);
  });

  it('ponto único devolve inclinação 0 (sem tendência mensurável)', () => {
    expect(linearSlope([{ x: 5, y: 70 }])).toBe(0);
  });
});

describe('calibrate — dados insuficientes', () => {
  it('com 13 dias válidos fica insufficient_data com w 0, k 1 e multiplicador 1', () => {
    const dias = janelaCompleta(2400).map((d, i) => (i < 15 ? { ...d, complete: false } : d));
    const r = calibrate(dias, HOJE);
    expect(r.validDays).toBe(13);
    expect(r.status).toBe('insufficient_data');
    expect(r.w).toBe(0);
    expect(r.k).toBe(1);
    expect(r.multiplier).toBe(1);
  });

  it('com 28 dias válidos mas só 3 pesagens fica insufficient_data', () => {
    const dias = janelaCompleta(2400, () => 70, (n) => n === 0 || n === 7 || n === 14);
    const r = calibrate(dias, HOJE);
    expect(r.validDays).toBe(28);
    expect(r.weighIns).toBe(3);
    expect(r.status).toBe('insufficient_data');
    expect(r.w).toBe(0);
    expect(r.k).toBe(1);
    expect(r.multiplier).toBe(1);
  });

  it('sem nenhum dia fica insufficient_data com contadores zerados', () => {
    const r = calibrate([], HOJE);
    expect(r.status).toBe('insufficient_data');
    expect(r.validDays).toBe(0);
    expect(r.weighIns).toBe(0);
    expect(r.multiplier).toBe(1);
  });

  it('exatamente 14 dias válidos e 4 pesagens já calibra', () => {
    const dias: CalibrationDay[] = [];
    for (let n = 13; n >= 0; n -= 1) {
      dias.push(dia(n, { intakeKcal: 2400, complete: true, ...(n % 4 === 0 ? { weightKg: 70 } : {}) }));
    }
    const r = calibrate(dias, HOJE);
    expect(r.validDays).toBe(14);
    expect(r.weighIns).toBe(4);
    expect(r.status).toBe('calibrated');
  });
});

describe('calibrate — dias válidos e janela', () => {
  it('dia com ingestão mas não marcado completo não conta como válido', () => {
    const dias = janelaCompleta(2400).map((d, i) => (i === 0 ? { ...d, complete: false } : d));
    expect(calibrate(dias, HOJE).validDays).toBe(27);
  });

  it('dia marcado completo sem ingestão não conta como válido', () => {
    const dias = janelaCompleta(2400).map((d, i) => (i === 0 ? semIngestao(d) : d));
    expect(calibrate(dias, HOJE).validDays).toBe(27);
  });

  it('a janela inclui hoje e hoje−27, mas não hoje−28', () => {
    const base: CalibrationDay[] = [];
    for (let n = 12; n >= 0; n -= 1) {
      base.push(dia(n, { intakeKcal: 2400, complete: true, ...(n % 3 === 0 ? { weightKg: 70 } : {}) }));
    }
    const fora = calibrate([dia(28, { intakeKcal: 2400, complete: true }), ...base], HOJE);
    expect(fora.validDays).toBe(13);
    expect(fora.status).toBe('insufficient_data');

    const dentro = calibrate([dia(27, { intakeKcal: 2400, complete: true }), ...base], HOJE);
    expect(dentro.validDays).toBe(14);
    expect(dentro.status).toBe('calibrated');
  });

  it('dias fora da janela (antes ou depois de hoje) não influenciam o resultado', () => {
    const dentro = janelaCompleta(2400);
    const extras: CalibrationDay[] = [
      dia(40, { intakeKcal: 5000, complete: true, weightKg: 90 }),
      dia(30, { intakeKcal: 5000, complete: true, weightKg: 50 }),
      { date: diasAtras(-1), intakeKcal: 5000, complete: true, formulaKcal: 2000, weightKg: 90 },
    ];
    const r = calibrate([...extras, ...dentro], HOJE);
    expect(r.validDays).toBe(28);
    expect(r.weighIns).toBe(4);
    expect(r.k).toBeCloseTo(1.2, 10);
  });

  it('conta pesagens só dos dias com weightKg dentro da janela', () => {
    const r = calibrate(janelaCompleta(2400, () => 70, (n) => n % 5 === 0), HOJE);
    expect(r.weighIns).toBe(6);
  });
});

describe('calibrate — fator k', () => {
  it('peso estável com ingestão 2.400 e fórmula 2.000 dá k observado 1,2 (dentro do limite)', () => {
    const r = calibrate(janelaCompleta(2400), HOJE);
    expect(r.status).toBe('calibrated');
    expect(r.weightSlopeKgPerDay).toBeCloseTo(0, 10);
    expect(r.observedKcal?.point).toBeCloseTo(2400, 6);
    expect(r.k).toBeCloseTo(1.2, 10);
  });

  it('k que seria 1,6 (ingestão 3.200 vs 2.000) é limitado a 1,3', () => {
    const r = calibrate(janelaCompleta(3200), HOJE);
    expect(r.observedKcal?.point).toBeCloseTo(3200, 6);
    expect(r.k).toBe(1.3);
  });

  it('k que seria 0,5 (ingestão 1.000 vs 2.000) é limitado a 0,7', () => {
    const r = calibrate(janelaCompleta(1000), HOJE);
    expect(r.observedKcal?.point).toBeCloseTo(1000, 6);
    expect(r.k).toBe(0.7);
  });
});

describe('calibrate — confiança w e multiplicador', () => {
  it('28 dias válidos e todos completos dão w 1 e multiplicador igual a k', () => {
    const r = calibrate(janelaCompleta(2400), HOJE);
    expect(r.w).toBeCloseTo(1, 10);
    expect(r.multiplier).toBeCloseTo(1.2, 10);
  });

  it('20 de 28 dias completos dão w = (20/28) × (20/28) e multiplicador w·k + (1 − w)', () => {
    const dias = janelaCompleta(2400).map((d, i) => (i < 8 ? { ...d, complete: false } : d));
    const r = calibrate(dias, HOJE);
    const w = (20 / 28) * (20 / 28);
    expect(r.validDays).toBe(20);
    expect(r.w).toBeCloseTo(w, 10);
    expect(r.k).toBeCloseTo(1.2, 10);
    expect(r.multiplier).toBeCloseTo(w * 1.2 + (1 - w), 10);
  });

  it('w fica entre 0 e 1 e o multiplicador entre K_BOUNDS mesmo com k limitado', () => {
    const r = calibrate(janelaCompleta(4000), HOJE);
    expect(r.w).toBeGreaterThan(0);
    expect(r.w).toBeLessThanOrEqual(1);
    expect(r.multiplier).toBeLessThanOrEqual(K_BOUNDS.max);
    expect(r.multiplier).toBeGreaterThanOrEqual(K_BOUNDS.min);
  });
});

describe('calibrate — gasto observado e faixa', () => {
  const pesoDiario = (n: number) => 80 - 0.05 * (27 - n);
  const todosOsDias = () => true;

  it('perda de 0,05 kg/dia com ingestão 2.000 dá observado ≈ 2.000 + 0,05 × 7.700 = 2.385', () => {
    const r = calibrate(janelaCompleta(2000, pesoDiario, todosOsDias), HOJE);
    const pesagens = Array.from({ length: 28 }, (_, i) => ({ x: i, y: pesoDiario(27 - i) }));
    const s = inclinacaoReferencia(pesagens);
    expect(r.status).toBe('calibrated');
    expect(r.weightSlopeKgPerDay).toBeCloseTo(s, 6);
    expect(r.weightSlopeKgPerDay).toBeLessThan(0);
    expect(r.observedKcal?.point).toBeCloseTo(2000 - s * RHO_KCAL_PER_KG.point, 3);
    expect(r.weightSlopeKgPerDay).toBeCloseTo(-0.05, 6);
    expect(r.observedKcal?.point).toBeCloseTo(2385, 3);
  });

  it('a faixa do observado usa ρ 5.500–9.500 e inclui o ponto', () => {
    const r = calibrate(janelaCompleta(2000, pesoDiario, todosOsDias), HOJE);
    const s = r.weightSlopeKgPerDay ?? NaN;
    const obs = r.observedKcal;
    expect(obs).toBeDefined();
    expect(obs?.min).toBeCloseTo(2000 - s * RHO_KCAL_PER_KG.min, 3);
    expect(obs?.max).toBeCloseTo(2000 - s * RHO_KCAL_PER_KG.max, 3);
    expect(obs?.min).toBeLessThanOrEqual(obs?.point ?? NaN);
    expect(obs?.max).toBeGreaterThanOrEqual(obs?.point ?? NaN);
  });

  it('peso estável dá faixa colapsada no ponto (sem incerteza de ρ)', () => {
    const obs = calibrate(janelaCompleta(2400), HOJE).observedKcal;
    expect(obs?.min).toBeCloseTo(2400, 6);
    expect(obs?.max).toBeCloseTo(2400, 6);
  });

  it('a faixa se alarga quando a inclinação do peso é maior em módulo', () => {
    const lenta = calibrate(janelaCompleta(2000, (n) => 80 - 0.02 * (27 - n), todosOsDias), HOJE).observedKcal;
    const rapida = calibrate(janelaCompleta(2000, pesoDiario, todosOsDias), HOJE).observedKcal;
    const largura = (o: typeof lenta) => (o ? o.max - o.min : NaN);
    expect(largura(lenta)).toBeGreaterThan(0);
    expect(largura(rapida)).toBeGreaterThan(largura(lenta));
  });

  it('ganho de peso reduz o observado abaixo da ingestão', () => {
    const r = calibrate(janelaCompleta(2000, (n) => 70 + 0.05 * (27 - n), todosOsDias), HOJE);
    expect(r.weightSlopeKgPerDay).toBeGreaterThan(0);
    expect(r.observedKcal?.point).toBeLessThan(2000);
  });
});

describe('calibrate — rastreabilidade e recusa de recomendação', () => {
  it('leva modelVersion energy-model@1 com e sem dados suficientes', () => {
    expect(calibrate(janelaCompleta(2400), HOJE).modelVersion).toBe('energy-model@1');
    expect(calibrate([], HOJE).modelVersion).toBe('energy-model@1');
  });

  it('não expõe chave nem texto de recomendação (déficit, meta, previsão de peso)', () => {
    const r = calibrate(janelaCompleta(2000, (n) => 80 - 0.05 * (27 - n), () => true), HOJE);
    const permitidas = [
      'status', 'validDays', 'weighIns', 'w', 'k', 'weightSlopeKgPerDay',
      'observedKcal', 'multiplier', 'needs', 'modelVersion',
    ];
    for (const chave of Object.keys(r)) expect(permitidas).toContain(chave);
    const texto = JSON.stringify(r);
    expect(texto).not.toMatch(/d[ée]ficit|meta\b|goal|target|previs|forecast|predict|recomend|recommend|projec/i);
  });
});

describe('dataNeeds', () => {
  /** 28 dias completos, pesagem 2×/semana (inclui 2 nos últimos 7 dias). */
  function tudoOk(): CalibrationDay[] {
    return janelaCompleta(2400, () => 70, (n) => n % 7 === 0 || n % 7 === 3);
  }

  it('devolve lista vazia quando perfil, pesagens e dias completos estão em dia', () => {
    expect(dataNeeds(tudoOk(), HOJE, true)).toEqual([]);
  });

  it('pede completar o perfil em primeiro lugar quando ele está incompleto', () => {
    const needs = dataNeeds([], HOJE, false);
    expect(needs[0]).toEqual({ kind: 'complete_profile' });
  });

  it('perfil incompleto com o resto em dia pede só complete_profile', () => {
    expect(dataNeeds(tudoOk(), HOJE, false)).toEqual([{ kind: 'complete_profile' }]);
  });

  it('pede pesagem quando há menos de 2 pesagens nos últimos 7 dias, com quantas faltam', () => {
    // pesagens em hoje−3 (dentro) e hoje−7, −14, −21, −10 (fora dos últimos 7 dias)
    const dias = janelaCompleta(2400, () => 70, (n) => [3, 7, 10, 14, 21].includes(n));
    expect(dataNeeds(dias, HOJE, true)).toEqual([{ kind: 'weigh_in', missingThisWeek: 1 }]);
  });

  it('sem pesagem nos últimos 7 dias pede 2', () => {
    const dias = janelaCompleta(2400, () => 70, (n) => [7, 10, 14, 21].includes(n));
    expect(dataNeeds(dias, HOJE, true)).toEqual([{ kind: 'weigh_in', missingThisWeek: 2 }]);
  });

  it('lista em ordem de data os dias dos últimos 7 dias com ingestão e não completos', () => {
    const dias = tudoOk().map((d) => {
      if (d.date === diasAtras(1) || d.date === diasAtras(5)) return { ...d, complete: false };
      if (d.date === diasAtras(9)) return { ...d, complete: false }; // fora dos 7 dias
      if (d.date === diasAtras(2)) return { ...semIngestao(d), complete: false }; // sem ingestão
      return d;
    });
    const needs = dataNeeds(dias, HOJE, true);
    expect(needs).toEqual([{ kind: 'mark_days_complete', pendingDates: [diasAtras(5), diasAtras(1)] }]);
  });

  it('informa quantos dias válidos e pesagens faltam para os mínimos', () => {
    // 8 dias válidos (hoje−7..hoje) e 1 pesagem antiga + 2 recentes = 3 pesagens
    const dias: CalibrationDay[] = [];
    for (let n = 7; n >= 0; n -= 1) {
      dias.push(dia(n, { intakeKcal: 2000, complete: true, ...(n === 7 || n === 2 || n === 0 ? { weightKg: 70 } : {}) }));
    }
    expect(dataNeeds(dias, HOJE, true)).toEqual([
      { kind: 'more_valid_days', remaining: 6 },
      { kind: 'more_weigh_ins', remaining: 1 },
    ]);
  });

  it('ordena por impacto: perfil, pesagem, marcar dias, dias válidos, pesagens', () => {
    const dias: CalibrationDay[] = [
      dia(3, { intakeKcal: 1800, complete: false }),
      dia(1, { intakeKcal: 2100, complete: false }),
      dia(0, { intakeKcal: 2000, complete: true }),
    ];
    expect(dataNeeds(dias, HOJE, false)).toEqual([
      { kind: 'complete_profile' },
      { kind: 'weigh_in', missingThisWeek: 2 },
      { kind: 'mark_days_complete', pendingDates: [diasAtras(3), diasAtras(1)] },
      { kind: 'more_valid_days', remaining: 13 },
      { kind: 'more_weigh_ins', remaining: 4 },
    ]);
  });
});
