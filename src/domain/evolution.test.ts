import { describe, expect, it } from 'vitest';
import type { WeightCondition, WeightLog } from './energy';
import {
  E1RM_FORMULA_VERSION,
  JUDGMENT_WORDS,
  consistencyWeeks,
  describeStrengthChange,
  estimateE1rm,
  strengthMarks,
  weightSeries,
  type StrengthMark,
} from './evolution';
import type { SetLog } from './training/types';
import type { IsoUtc, LocalDate } from './types';

/**
 * T-326 (H25, D3-15): Evolução no domínio. Só descreve, nunca julga.
 * Contratos inferidos:
 * - Epley: e1RM = carga × (1 + reps ÷ 30), em gramas inteiros; margem de ±10%
 *   (`E1RM_MARGIN`) sobre o e1RM; versão `e1rm-epley@1` em cada marca.
 *   Carga ≤ 0 ou repetições que não são inteiro ≥ 1 ⇒ lança.
 * - `strengthMarks`: só séries de trabalho do exercício com carga e repetições;
 *   uma marca por dia local (no fuso dado), a de maior e1RM; em ordem de data.
 * - `describeStrengthChange` compara a CARGA da primeira e da última marca:
 *   "sua carga no <nome> subiu de 40 para 50 kg em 8 semanas" (ou "ficou igual em
 *   40 kg", ou "desceu de 50 para 40 kg"); semanas inteiras entre as datas, com
 *   singular "1 semana"; kg no formato pt-BR ("42,5"). Menos de 2 marcas ⇒ undefined.
 * - `weightSeries`: uma série por condição (sem condição = 'unknown'), em ordem de
 *   data; a média móvel de 7 dias usa as pesagens da MESMA condição de `data − 6`
 *   até `data` (inclusive), arredondada ao grama.
 * - `consistencyWeeks`: semanas de segunda a domingo que tocam [from, to]; treinos
 *   feitos na semana (só datas dentro do intervalo); água média = média dos dias da
 *   semana, dentro do intervalo, que têm registro (semana sem registro ⇒ 0).
 */

const SP = 'America/Sao_Paulo';
const SUPINO = 'cat-supino-reto-barra';

/** Meio-dia em São Paulo (UTC−3) numa data local → UTC. */
function meioDia(data: LocalDate): IsoUtc {
  return `${data}T15:00:00.000Z`;
}

let seq = 0;
function serie(data: LocalDate | IsoUtc, loadGrams: number | undefined, reps: number | undefined, extra: Partial<SetLog> = {}): SetLog {
  seq += 1;
  const s: SetLog = {
    id: `s-${seq}`,
    sessionId: `sessao-${data}`,
    exerciseId: SUPINO,
    exerciseNameSnapshot: 'Supino reto com barra',
    trackingModeSnapshot: 'weight_reps',
    setIndex: seq,
    isWarmup: false,
    loggedAtUtc: data.length === 10 ? meioDia(data) : data,
    ...extra,
  };
  if (loadGrams !== undefined) s.loadGrams = loadGrams;
  if (reps !== undefined) s.reps = reps;
  return s;
}

function marca(date: LocalDate, loadGrams: number, reps: number): StrengthMark {
  return { date, loadGrams, reps, ...estimateE1rm(loadGrams, reps) };
}

function pesagem(date: LocalDate, weightGrams: number, condition?: WeightCondition): WeightLog {
  const log: WeightLog = {
    id: `p-${date}-${condition ?? 'x'}-${weightGrams}`,
    weightGrams,
    recordedAtUtc: meioDia(date),
    localDate: date,
    timeZoneId: SP,
    createdAtUtc: meioDia(date),
  };
  if (condition !== undefined) log.condition = condition;
  return log;
}

/** Lança por uma regra de verdade, não pelo stub do andaime ("não implementado"). */
function lancaPelaRegra(fn: () => unknown): void {
  let erro: unknown;
  try {
    fn();
  } catch (e) {
    erro = e;
  }
  expect(erro, 'deveria lançar').toBeInstanceOf(Error);
  expect((erro as Error).message).not.toMatch(/não implementado/);
}

/** Texto sem acento e minúsculo, para procurar palavras de julgamento como palavra inteira. */
function palavras(texto: string): string[] {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 0);
}

const PROIBIDAS = JUDGMENT_WORDS.map((w) => palavras(w)[0] ?? w);

function semJulgamento(texto: string): void {
  const achadas = palavras(texto).filter((p) => PROIBIDAS.includes(p));
  expect(achadas, `"${texto}"`).toEqual([]);
}

describe('estimateE1rm (Epley, versionado)', () => {
  it('40 kg × 10 ⇒ ≈ 53,3 kg', () => {
    expect(Math.abs(estimateE1rm(40_000, 10).e1rmGrams - 53_333)).toBeLessThanOrEqual(1);
  });

  it('50 kg × 8 ⇒ ≈ 63,3 kg', () => {
    expect(Math.abs(estimateE1rm(50_000, 8).e1rmGrams - 63_333)).toBeLessThanOrEqual(1);
  });

  it('devolve gramas inteiros', () => {
    expect(Number.isInteger(estimateE1rm(42_500, 7).e1rmGrams)).toBe(true);
  });

  it('a margem é de ±10% sobre a estimativa', () => {
    const e = estimateE1rm(40_000, 10);
    expect(Math.abs(e.e1rmMinGrams - 48_000)).toBeLessThanOrEqual(1);
    expect(Math.abs(e.e1rmMaxGrams - 58_667)).toBeLessThanOrEqual(1);
  });

  it('indica a versão da fórmula', () => {
    expect(estimateE1rm(40_000, 10).formulaVersion).toBe(E1RM_FORMULA_VERSION);
  });

  it.each([
    [0, 10],
    [-1_000, 10],
    [40_000, 0],
    [40_000, 2.5],
    [40_000, Number.NaN],
  ])('carga %d g × %d reps ⇒ lança', (carga, reps) => {
    lancaPelaRegra(() => estimateE1rm(carga, reps));
  });
});

describe('strengthMarks', () => {
  it('aceite H25: 40 × 10 em 01/10 e 50 × 8 em 26/11 ⇒ duas marcas, em ordem de data', () => {
    const marcas = strengthMarks([serie('2026-11-26', 50_000, 8), serie('2026-10-01', 40_000, 10)], SUPINO, SP);
    expect(marcas.map(({ date, loadGrams, reps }) => ({ date, loadGrams, reps }))).toEqual([
      { date: '2026-10-01', loadGrams: 40_000, reps: 10 },
      { date: '2026-11-26', loadGrams: 50_000, reps: 8 },
    ]);
  });

  it('aceite H25: cada marca traz a força estimada com margem e versão', () => {
    const [a, b] = strengthMarks([serie('2026-10-01', 40_000, 10), serie('2026-11-26', 50_000, 8)], SUPINO, SP);
    expect(a).toMatchObject(estimateE1rm(40_000, 10));
    expect(b).toMatchObject(estimateE1rm(50_000, 8));
  });

  it('no mesmo dia fica a série de maior e1RM (40 × 10 vence 45 × 5)', () => {
    const marcas = strengthMarks([serie('2026-10-01', 45_000, 5), serie('2026-10-01', 40_000, 10)], SUPINO, SP);
    expect(marcas).toHaveLength(1);
    expect(marcas[0]).toMatchObject({ loadGrams: 40_000, reps: 10 });
  });

  it('o dia é o local do fuso: 22:00 de 01/10 em São Paulo (01:00 UTC de 02/10) conta em 01/10', () => {
    const [m] = strengthMarks([serie('2026-10-02T01:00:00.000Z', 40_000, 10)], SUPINO, SP);
    expect(m?.date).toBe('2026-10-01');
  });

  it('aquecimento não conta', () => {
    expect(strengthMarks([serie('2026-10-01', 60_000, 10, { isWarmup: true })], SUPINO, SP)).toEqual([]);
  });

  it('outro exercício não conta', () => {
    expect(strengthMarks([serie('2026-10-01', 40_000, 10, { exerciseId: 'cat-agachamento' })], SUPINO, SP)).toEqual([]);
  });

  it('série sem carga (peso do corpo) ou sem repetições não conta', () => {
    const series = [
      serie('2026-10-01', undefined, 12, { trackingModeSnapshot: 'bodyweight_reps' }),
      serie('2026-10-02', 40_000, undefined),
      serie('2026-10-03', 40_000, 0),
    ];
    expect(strengthMarks(series, SUPINO, SP)).toEqual([]);
  });

  it('sem séries ⇒ nenhuma marca', () => {
    expect(strengthMarks([], SUPINO, SP)).toEqual([]);
  });
});

describe('describeStrengthChange (só descreve)', () => {
  it('aceite H25: "sua carga no supino subiu de 40 para 50 kg em 8 semanas"', () => {
    const aceite = [marca('2026-10-01', 40_000, 10), marca('2026-11-26', 50_000, 8)];
    expect(describeStrengthChange('supino', aceite)).toMatch(/^sua carga no supino subiu de 40 para 50 kg em 8 semanas\.?$/i);
  });

  it('carga igual ⇒ "ficou igual em 40 kg"', () => {
    const texto = describeStrengthChange('supino', [marca('2026-10-01', 40_000, 10), marca('2026-11-26', 40_000, 12)]);
    expect(texto).toMatch(/ficou igual em 40 kg/i);
  });

  it('carga menor ⇒ "desceu de 50 para 40 kg"', () => {
    const texto = describeStrengthChange('supino', [marca('2026-10-01', 50_000, 8), marca('2026-11-26', 40_000, 10)]);
    expect(texto).toMatch(/desceu de 50 para 40 kg em 8 semanas/i);
  });

  it('compara a primeira e a última marca, não a maior', () => {
    const texto = describeStrengthChange('supino', [
      marca('2026-10-01', 40_000, 10),
      marca('2026-10-15', 60_000, 5),
      marca('2026-11-26', 50_000, 8),
    ]);
    expect(texto).toMatch(/subiu de 40 para 50 kg/i);
  });

  it('kg quebrado no formato pt-BR ("42,5 kg")', () => {
    const texto = describeStrengthChange('supino', [marca('2026-10-01', 40_000, 10), marca('2026-10-29', 42_500, 10)]);
    expect(texto).toMatch(/subiu de 40 para 42,5 kg em 4 semanas/i);
  });

  it('7 dias ⇒ "em 1 semana" (singular)', () => {
    const texto = describeStrengthChange('supino', [marca('2026-10-01', 40_000, 10), marca('2026-10-08', 42_000, 10)]);
    expect(texto).toMatch(/em 1 semana\b/i);
  });

  it('uma marca só ⇒ sem frase', () => {
    expect(describeStrengthChange('supino', [marca('2026-10-01', 40_000, 10)])).toBeUndefined();
  });

  it('nenhuma marca ⇒ sem frase', () => {
    expect(describeStrengthChange('supino', [])).toBeUndefined();
  });
});

describe('textos sem adjetivo de avaliação', () => {
  // As marcas são montadas dentro do teste (estimateE1rm ainda é stub na coleta).
  const CASOS: Array<[string, Array<[LocalDate, number, number]>]> = [
    ['subiu', [['2026-10-01', 40_000, 10], ['2026-11-26', 50_000, 8]]],
    ['ficou igual', [['2026-10-01', 40_000, 10], ['2026-11-26', 40_000, 10]]],
    ['desceu', [['2026-10-01', 50_000, 8], ['2026-11-26', 40_000, 10]]],
  ];

  it.each(CASOS)('frase de "%s" não contém nenhuma palavra de julgamento', (_caso, entradas) => {
    const texto = describeStrengthChange('supino', entradas.map(([d, c, r]) => marca(d, c, r)));
    expect(texto).toBeTypeOf('string');
    semJulgamento(texto ?? '');
  });
});

describe('weightSeries (por condição, média móvel de 7 dias)', () => {
  it('separa as pesagens por condição', () => {
    const series = weightSeries([pesagem('2026-12-01', 80_000, 'fasting'), pesagem('2026-12-01', 81_500, 'post_workout')]);
    expect(Object.keys(series).sort()).toEqual(['fasting', 'post_workout']);
  });

  it('pesagem sem condição vai para "unknown"', () => {
    expect(weightSeries([pesagem('2026-12-01', 80_000)]).unknown?.map((p) => p.weightGrams)).toEqual([80_000]);
  });

  it('condição sem pesagem não aparece', () => {
    expect(weightSeries([pesagem('2026-12-01', 80_000, 'fasting')])).not.toHaveProperty('other');
  });

  it('cada série fica em ordem de data', () => {
    const s = weightSeries([pesagem('2026-12-05', 79_000, 'fasting'), pesagem('2026-12-01', 80_000, 'fasting')]);
    expect(s.fasting?.map((p) => p.date)).toEqual(['2026-12-01', '2026-12-05']);
  });

  it('a média móvel inclui o dia de 6 dias antes', () => {
    const s = weightSeries([pesagem('2026-12-01', 80_000, 'fasting'), pesagem('2026-12-07', 82_000, 'fasting')]);
    expect(s.fasting?.[1]?.movingAverageGrams).toBe(81_000);
  });

  it('a média móvel não inclui o dia de 7 dias antes', () => {
    const s = weightSeries([pesagem('2026-12-01', 80_000, 'fasting'), pesagem('2026-12-08', 82_000, 'fasting')]);
    expect(s.fasting?.[1]?.movingAverageGrams).toBe(82_000);
  });

  it('a primeira pesagem tem média igual a ela mesma', () => {
    expect(weightSeries([pesagem('2026-12-01', 80_000, 'fasting')]).fasting?.[0]).toEqual({
      date: '2026-12-01',
      weightGrams: 80_000,
      movingAverageGrams: 80_000,
    });
  });

  it('a média de uma condição não mistura pesagens de outra', () => {
    const s = weightSeries([
      pesagem('2026-12-01', 80_000, 'fasting'),
      pesagem('2026-12-02', 84_000, 'post_workout'),
      pesagem('2026-12-03', 81_000, 'fasting'),
    ]);
    expect(s.fasting?.map((p) => p.movingAverageGrams)).toEqual([80_000, 80_500]);
    expect(s.post_workout?.map((p) => p.movingAverageGrams)).toEqual([84_000]);
  });

  it('a média é arredondada ao grama', () => {
    const s = weightSeries([
      pesagem('2026-12-01', 80_000, 'fasting'),
      pesagem('2026-12-02', 80_000, 'fasting'),
      pesagem('2026-12-03', 80_001, 'fasting'),
    ]);
    expect(Number.isInteger(s.fasting?.[2]?.movingAverageGrams)).toBe(true);
  });

  it('sem pesagens ⇒ nenhuma série', () => {
    expect(weightSeries([])).toEqual({});
  });
});

describe('consistencyWeeks (constância)', () => {
  it('semanas de segunda a domingo que tocam o intervalo', () => {
    const semanas = consistencyWeeks({ completedWorkoutDates: [], waterTotalsByDate: {}, from: '2026-11-30', to: '2026-12-13' });
    expect(semanas.map((s) => s.weekStart)).toEqual(['2026-11-30', '2026-12-07']);
  });

  it('intervalo que começa numa quarta parte da segunda daquela semana', () => {
    const semanas = consistencyWeeks({ completedWorkoutDates: [], waterTotalsByDate: {}, from: '2026-12-02', to: '2026-12-08' });
    expect(semanas.map((s) => s.weekStart)).toEqual(['2026-11-30', '2026-12-07']);
  });

  it('conta os treinos feitos em cada semana', () => {
    const semanas = consistencyWeeks({
      completedWorkoutDates: ['2026-11-30', '2026-12-02', '2026-12-04', '2026-12-09'],
      waterTotalsByDate: {},
      from: '2026-11-30',
      to: '2026-12-13',
    });
    expect(semanas.map((s) => s.workoutsDone)).toEqual([3, 1]);
  });

  it('semana sem treino aparece com 0', () => {
    const semanas = consistencyWeeks({ completedWorkoutDates: ['2026-11-30'], waterTotalsByDate: {}, from: '2026-11-30', to: '2026-12-13' });
    expect(semanas[1]).toMatchObject({ weekStart: '2026-12-07', workoutsDone: 0 });
  });

  it('treino fora do intervalo não conta', () => {
    const semanas = consistencyWeeks({
      completedWorkoutDates: ['2026-11-30', '2026-12-03'],
      waterTotalsByDate: {},
      from: '2026-12-02',
      to: '2026-12-06',
    });
    expect(semanas.map((s) => s.workoutsDone)).toEqual([1]);
  });

  it('água média = média dos dias com registro na semana', () => {
    const semanas = consistencyWeeks({
      completedWorkoutDates: [],
      waterTotalsByDate: { '2026-11-30': 2_000, '2026-12-01': 1_500, '2026-12-03': 2_500 },
      from: '2026-11-30',
      to: '2026-12-06',
    });
    expect(semanas[0]?.averageWaterMl).toBe(2_000);
  });

  it('semana sem registro de água ⇒ média 0', () => {
    const semanas = consistencyWeeks({ completedWorkoutDates: [], waterTotalsByDate: { '2026-11-30': 2_000 }, from: '2026-11-30', to: '2026-12-13' });
    expect(semanas[1]?.averageWaterMl).toBe(0);
  });

  it('a média de água é em ml inteiros', () => {
    const semanas = consistencyWeeks({
      completedWorkoutDates: [],
      waterTotalsByDate: { '2026-11-30': 1_000, '2026-12-01': 1_000, '2026-12-02': 1_001 },
      from: '2026-11-30',
      to: '2026-12-06',
    });
    expect(Number.isInteger(semanas[0]?.averageWaterMl)).toBe(true);
  });
});
