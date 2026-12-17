import { describe, expect, it } from 'vitest';
import type { WeightCondition } from './energy';
import { CALIBRATION_WINDOW_DAYS, RHO_KCAL_PER_KG, calibrate, type CalibrationDay } from './energy-calibration';
import type { LocalDate } from './types';

/**
 * T-315 (H24, D3-15): a calibração só compara pesagens da mesma condição.
 * Regressão com um intercepto por condição e uma inclinação comum (cada grupo é
 * centrado na própria média antes do mínimo quadrado). Pesagens sem condição
 * (antigas) formam um grupo só, e o resultado fica idêntico ao do corte 2.
 * Uma condição com uma única pesagem não entra.
 *
 * Contrato inferido (o andaime não declara como a condição chega a `calibrate`):
 * `CalibrationDay.weightCondition?: WeightCondition`, ao lado de `weightKg`
 * (a condição da pesagem daquele dia; ausente = sem condição).
 * Também inferido: a pesagem que não entra na regressão não conta em `weighIns`
 * nem no espalhamento mínimo (MIN_WEIGH_IN_SPAN_DAYS).
 */

type DiaComCondicao = CalibrationDay & { weightCondition?: WeightCondition };

const HOJE: LocalDate = '2026-03-31';
const INGESTAO = 2_000;
/** Tendência real: −0,05 kg/dia. */
const INCLINACAO = -0.05;

function diasAtras(n: number): LocalDate {
  const [y = 0, m = 1, d = 1] = HOJE.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}

/** Peso da tendência `n` dias antes de hoje (80 kg 27 dias atrás). */
function tendencia(n: number): number {
  return 80 + INCLINACAO * (CALIBRATION_WINDOW_DAYS - 1 - n);
}

interface Pesagem {
  n: number;
  kg: number;
  condicao?: WeightCondition;
}

/** 28 dias completos de 2.000 kcal, fórmula 2.000, com as pesagens dadas. */
function janela(pesagens: readonly Pesagem[]): DiaComCondicao[] {
  const dias: DiaComCondicao[] = [];
  for (let n = CALIBRATION_WINDOW_DAYS - 1; n >= 0; n -= 1) {
    const dia: DiaComCondicao = { date: diasAtras(n), complete: true, intakeKcal: INGESTAO, formulaKcal: 2_000 };
    const p = pesagens.find((x) => x.n === n);
    if (p) {
      dia.weightKg = p.kg;
      if (p.condicao !== undefined) dia.weightCondition = p.condicao;
    }
    dias.push(dia);
  }
  return dias;
}

function semCondicao(dias: readonly DiaComCondicao[]): CalibrationDay[] {
  return dias.map(({ weightCondition: _c, ...resto }) => resto);
}

function pesagem(n: number, condicao?: WeightCondition, deslocamentoKg = 0): Pesagem {
  const p: Pesagem = { n, kg: tendencia(n) + deslocamentoKg };
  if (condicao !== undefined) p.condicao = condicao;
  return p;
}

/** Jejum no começo da janela e "depois do treino" (+1,5 kg) no fim: misturar puxa a inclinação. */
const JEJUM_CEDO_POS_TREINO_TARDE: Pesagem[] = [
  ...[27, 24, 21, 18].map((n) => pesagem(n, 'fasting')),
  ...[9, 6, 3, 0].map((n) => pesagem(n, 'post_workout', 1.5)),
];

describe('calibrate: intercepto por condição e inclinação comum', () => {
  it('jejum e "depois do treino" com 1,5 kg de diferença ⇒ inclinação = a tendência real (−0,05 kg/dia)', () => {
    const r = calibrate(janela(JEJUM_CEDO_POS_TREINO_TARDE), HOJE);
    expect(r.status).toBe('calibrated');
    expect(r.weightSlopeKgPerDay).toBeCloseTo(INCLINACAO, 9);
  });

  it('(controle) misturando as condições num grupo só, a inclinação sairia errada', () => {
    const misturado = calibrate(semCondicao(janela(JEJUM_CEDO_POS_TREINO_TARDE)), HOJE);
    expect(misturado.weightSlopeKgPerDay).toBeGreaterThan(0);
  });

  it('a diferença entre condições não vira ruído: sem resíduo, a faixa do observado só tem a incerteza de ρ', () => {
    const r = calibrate(janela(JEJUM_CEDO_POS_TREINO_TARDE), HOJE);
    if (r.status !== 'calibrated') throw new Error('deveria calibrar');
    expect(r.observedKcal.point).toBeCloseTo(INGESTAO - INCLINACAO * RHO_KCAL_PER_KG.point, 6);
    expect(r.observedKcal.min).toBeCloseTo(INGESTAO - INCLINACAO * RHO_KCAL_PER_KG.min, 6);
    expect(r.observedKcal.max).toBeCloseTo(INGESTAO - INCLINACAO * RHO_KCAL_PER_KG.max, 6);
  });

  it('pesagens antigas (sem condição) e em jejum são grupos diferentes', () => {
    const r = calibrate(
      janela([...[27, 24, 21, 18].map((n) => pesagem(n)), ...[9, 6, 3, 0].map((n) => pesagem(n, 'fasting', -2))]),
      HOJE,
    );
    expect(r.weightSlopeKgPerDay).toBeCloseTo(INCLINACAO, 9);
  });

  it('três condições, cada uma com o seu deslocamento, dão a mesma inclinação comum', () => {
    const r = calibrate(
      janela([
        ...[27, 20, 13].map((n) => pesagem(n, 'fasting')),
        ...[25, 16, 7].map((n) => pesagem(n, 'post_workout', 1.2)),
        ...[22, 10, 1].map((n) => pesagem(n, 'other', 0.6)),
      ]),
      HOJE,
    );
    expect(r.weightSlopeKgPerDay).toBeCloseTo(INCLINACAO, 9);
  });

  it('todas as pesagens na mesma condição ⇒ resultado idêntico ao das pesagens sem condição', () => {
    const pesos = [27, 20, 13, 6, 0].map((n, i) => ({ n, kg: tendencia(n) + (i % 2 === 0 ? 0.3 : -0.2) }));
    const comCondicao = calibrate(janela(pesos.map((p) => ({ ...p, condicao: 'fasting' as const }))), HOJE);
    const semNenhuma = calibrate(janela(pesos), HOJE);
    expect(comCondicao).toEqual(semNenhuma);
  });
});

describe('calibrate: condição com uma única pesagem não entra', () => {
  const COM_AVULSA: Pesagem[] = [...[27, 20, 13, 6, 0].map((n) => pesagem(n, 'fasting')), pesagem(10, 'other', 3)];

  it('a pesagem avulsa não muda a inclinação', () => {
    expect(calibrate(janela(COM_AVULSA), HOJE).weightSlopeKgPerDay).toBeCloseTo(INCLINACAO, 9);
  });

  it('a pesagem avulsa não conta em weighIns', () => {
    expect(calibrate(janela(COM_AVULSA), HOJE).weighIns).toBe(5);
  });

  it('sem ela, sobram 3 pesagens (abaixo do mínimo de 4) ⇒ dados insuficientes', () => {
    const r = calibrate(janela([...[27, 18, 9].map((n) => pesagem(n, 'fasting')), pesagem(0, 'post_workout', 1)]), HOJE);
    expect(r.status).toBe('insufficient_data');
  });

  it('o espalhamento mínimo conta só as pesagens que entram (avulsa 27 dias atrás não espalha)', () => {
    // Jejum em 8, 6, 4, 2 e 0 dias atrás: 8 dias de distância (< 10).
    const r = calibrate(janela([pesagem(27, 'other', 2), ...[8, 6, 4, 2, 0].map((n) => pesagem(n, 'fasting'))]), HOJE);
    expect(r.status).toBe('insufficient_data');
  });

  it('duas pesagens na mesma condição já formam um grupo', () => {
    const r = calibrate(
      janela([...[27, 20, 13, 6].map((n) => pesagem(n, 'fasting')), pesagem(24, 'other', 3), pesagem(3, 'other', 3)]),
      HOJE,
    );
    expect(r.weighIns).toBe(6);
    expect(r.weightSlopeKgPerDay).toBeCloseTo(INCLINACAO, 9);
  });
});
