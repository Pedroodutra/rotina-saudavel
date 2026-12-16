import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_FACTORS,
  ENERGY_MODEL_VERSION,
  MET_SOURCE,
  REE_MARGIN,
  TRAINING_MARGIN,
  TRAINING_MET,
  dailyBalance,
  estimateDay,
  profileAt,
  restingEnergyKcal,
  trainingNetKcal,
  trainingSessionEnergy,
  weightAt,
  type DailyEnergyEstimate,
  type EnergyProfile,
  type SetForEnergy,
  type TrainingForEnergy,
  type WeightLog,
} from './energy';

/*
 * Contratos assumidos (T-104, H15 + D14 + D-E1):
 * - Arredondamento não é contrato: valores em kcal são comparados com tolerância de 1 kcal.
 * - Idade = ano de `localDate` − `birthYear` (D14).
 * - `missing` é comparado sem ordem.
 * - Gasto: mín = REE×fator×0,9 + treino×0,75; máx = REE×fator×1,1 + treino×1,25.
 * - Treino em `estimateDay` usa `TRAINING_MET[profile.trainingIntensity]` e a duração
 *   `startedAtUtc → endedAtUtc`.
 * - trainingSessionEnergy:
 *   - séries ordenadas por `loggedAtUtc` (o instante em que a série foi registrada = fim dela);
 *   - trabalho = `durationSeconds` se houver, senão reps × (secondsPerRep do exercício ?? 3);
 *   - descanso entre a série i−1 e a i = max(0, gap − trabalho da série i), limitado a
 *     2× o descanso planejado do exercício da série i−1 (o descanso que segue aquela série);
 *   - sem descanso planejado: o gap é limitado a 300 s;
 *   - sem horário (`loggedAtUtc` vazio): usa o descanso planejado (0 se não houver);
 *   - não há descanso depois da última série;
 *   - aquecimento conta no tempo de trabalho (MET leve), mas não no volume.
 */

const TOL = 1;
function aprox(actual: number, expected: number, tol = TOL): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

const MET_DESCANSO = 1.5;
const RECOMENDACAO = /d[ée]ficit|super[áa]vit|\bmeta\b|recomend|perder peso|perda de peso|7[.,]?700|\bbom\b|\bruim\b|piso cal/i;

let seq = 0;
function perfil(extra: Partial<EnergyProfile> = {}): EnergyProfile {
  seq += 1;
  return {
    id: `perfil-${seq}`,
    effectiveFrom: '2026-01-01',
    heightCm: 180,
    birthYear: 1996,
    sex: 'male',
    activityLevel: 'mostly_sitting',
    trainingIntensity: 'moderate',
    createdAtUtc: '2026-01-01T12:00:00.000Z',
    ...extra,
  };
}

function peso(localDate: string, weightGrams: number, recordedAtUtc = `${localDate}T12:00:00.000Z`): WeightLog {
  seq += 1;
  return {
    id: `peso-${seq}`,
    weightGrams,
    recordedAtUtc,
    localDate,
    timeZoneId: 'America/Sao_Paulo',
    createdAtUtc: recordedAtUtc,
  };
}

function treino(startedAtUtc: string, endedAtUtc: string): TrainingForEnergy {
  return { startedAtUtc, endedAtUtc };
}

function estimativaOk(estimate: DailyEnergyEstimate) {
  if (!estimate.ok) throw new Error(`estimativa esperada, veio missing=${estimate.missing.join(',')}`);
  return estimate;
}

describe('restingEnergyKcal (Mifflin-St Jeor)', () => {
  it('calcula o masculino: 80 kg, 180 cm, 30 anos ⇒ 800 + 1125 − 150 + 5 = 1780', () => {
    aprox(restingEnergyKcal({ weightKg: 80, heightCm: 180, ageYears: 30, sex: 'male' }), 1780);
  });

  it('calcula o feminino: 60 kg, 160 cm, 25 anos ⇒ 600 + 1000 − 125 − 161 = 1314', () => {
    aprox(restingEnergyKcal({ weightKg: 60, heightCm: 160, ageYears: 25, sex: 'female' }), 1314);
  });

  it('difere 166 kcal entre os sexos com as mesmas medidas', () => {
    const base = { weightKg: 70, heightCm: 170, ageYears: 40 };
    const m = restingEnergyKcal({ ...base, sex: 'male' });
    const f = restingEnergyKcal({ ...base, sex: 'female' });
    // 700 + 1062,5 − 200 = 1562,5 ⇒ masc. 1567,5 / fem. 1401,5
    aprox(m, 1567.5);
    aprox(f, 1401.5);
    aprox(m - f, 166);
  });
});

describe('trainingNetKcal ((MET − 1) × kg × h)', () => {
  it('dá 320 kcal para MET 5 por 1 h a 80 kg', () => {
    aprox(trainingNetKcal(5, 80, 3600), 320);
  });

  it('dá 175 kcal para MET 6 por 30 min a 70 kg', () => {
    aprox(trainingNetKcal(6, 70, 1800), 175);
  });

  it('dá 0 sem duração', () => {
    expect(trainingNetKcal(6, 70, 0)).toBe(0);
  });
});

describe('constantes do modelo', () => {
  it('usa a versão energy-model@1 e margens de 10% e 25%', () => {
    expect(ENERGY_MODEL_VERSION).toBe('energy-model@1');
    expect(REE_MARGIN).toBe(0.1);
    expect(TRAINING_MARGIN).toBe(0.25);
  });

  it('usa os fatores 1,2 / 1,4 / 1,6', () => {
    expect(ACTIVITY_FACTORS).toEqual({ mostly_sitting: 1.2, standing_walking: 1.4, physical_work: 1.6 });
  });

  it('tem MET acima de 1 e código do Compendium preenchido para cada intensidade', () => {
    for (const intensity of ['light', 'moderate', 'vigorous'] as const) {
      const linha = TRAINING_MET[intensity];
      expect(linha.met).toBeGreaterThan(1);
      expect(linha.compendiumCode.trim()).not.toBe('');
      expect(linha.compendiumCode).not.toMatch(/a conferir/i);
    }
  });

  it('ordena os MET: leve < moderado < vigoroso', () => {
    expect(TRAINING_MET.light.met).toBeLessThan(TRAINING_MET.moderate.met);
    expect(TRAINING_MET.moderate.met).toBeLessThan(TRAINING_MET.vigorous.met);
  });

  it('cita o Compendium de 2024', () => {
    expect(MET_SOURCE).toMatch(/2024 Adult Compendium/);
  });
});

describe('profileAt', () => {
  const jan = perfil({ effectiveFrom: '2026-01-01', activityLevel: 'mostly_sitting' });
  const mar = perfil({ effectiveFrom: '2026-03-01', activityLevel: 'physical_work' });

  it('escolhe o perfil de maior effectiveFrom até a data, em qualquer ordem', () => {
    expect(profileAt([mar, jan], '2026-02-15')?.id).toBe(jan.id);
    expect(profileAt([mar, jan], '2026-04-01')?.id).toBe(mar.id);
  });

  it('vale a partir do próprio dia de effectiveFrom', () => {
    expect(profileAt([jan, mar], '2026-03-01')?.id).toBe(mar.id);
  });

  it('devolve undefined antes do primeiro perfil', () => {
    expect(profileAt([jan, mar], '2025-12-31')).toBeUndefined();
  });

  it('devolve undefined sem perfis', () => {
    expect(profileAt([], '2026-03-01')).toBeUndefined();
  });
});

describe('weightAt', () => {
  it('pega o último peso registrado até o dia', () => {
    const a = peso('2026-03-01', 80000);
    const b = peso('2026-03-05', 79500);
    const c = peso('2026-03-10', 79000);
    expect(weightAt([c, a, b], '2026-03-07')?.id).toBe(b.id);
  });

  it('inclui um peso registrado no próprio dia', () => {
    const a = peso('2026-03-01', 80000);
    const b = peso('2026-03-05', 79500);
    expect(weightAt([a, b], '2026-03-05')?.id).toBe(b.id);
  });

  it('no mesmo dia, usa o registro mais recente', () => {
    const manha = peso('2026-03-05', 79800, '2026-03-05T10:00:00.000Z');
    const noite = peso('2026-03-05', 80300, '2026-03-05T23:00:00.000Z');
    expect(weightAt([noite, manha], '2026-03-05')?.id).toBe(noite.id);
  });

  it('devolve undefined sem peso até o dia', () => {
    expect(weightAt([peso('2026-03-10', 79000)], '2026-03-09')).toBeUndefined();
  });
});

describe('estimateDay', () => {
  const DIA = '2026-06-10';

  it('lista tudo o que falta sem perfil nem peso', () => {
    const r = estimateDay({ localDate: DIA, profile: undefined, weightGrams: undefined, trainings: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect([...r.missing].sort()).toEqual(['activityLevel', 'birthYear', 'height', 'sex', 'weight']);
    expect(r.modelVersion).toBe('energy-model@1');
    expect(r.localDate).toBe(DIA);
  });

  it('lista só o peso quando o perfil está completo', () => {
    const r = estimateDay({ localDate: DIA, profile: perfil(), weightGrams: undefined, trainings: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missing).toEqual(['weight']);
  });

  it('lista os campos ausentes do perfil', () => {
    const { heightCm: _h, sex: _s, ...p } = perfil();
    const r = estimateDay({ localDate: DIA, profile: p, weightGrams: 80000, trainings: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect([...r.missing].sort()).toEqual(['height', 'sex']);
  });

  it('calcula REE com idade = ano do dia − ano de nascimento', () => {
    // 2026 − 1996 = 30 anos; 80 kg, 180 cm, masc. ⇒ 1780
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings: [] }));
    aprox(r.reeKcal, 1780);
    expect(r.modelVersion).toBe('energy-model@1');
    expect(r.localDate).toBe(DIA);
  });

  it('aplica o fator do nível de atividade e a margem de ±10% sem treino', () => {
    const r = estimativaOk(
      estimateDay({ localDate: DIA, profile: perfil({ activityLevel: 'standing_walking' }), weightGrams: 80000, trainings: [] }),
    );
    // 1780 × 1,4 = 2492 ⇒ [2242,8 ; 2741,2]
    expect(r.activityFactor).toBe(1.4);
    expect(r.trainingNetKcal).toBe(0);
    aprox(r.expenditure.min, 2242.8);
    aprox(r.expenditure.max, 2741.2);
  });

  it('usa o fator 1,6 para trabalho físico e o REE feminino', () => {
    // 60 kg, 160 cm, 2026 − 2001 = 25 anos, fem. ⇒ 1314; × 1,6 = 2102,4
    const p = perfil({ sex: 'female', heightCm: 160, birthYear: 2001, activityLevel: 'physical_work' });
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: p, weightGrams: 60000, trainings: [] }));
    aprox(r.reeKcal, 1314);
    expect(r.activityFactor).toBe(1.6);
    aprox(r.expenditure.min, 2102.4 * 0.9);
    aprox(r.expenditure.max, 2102.4 * 1.1);
  });

  it('soma o treino com MET líquido da intensidade do perfil e margem de ±25%', () => {
    const p = perfil({ trainingIntensity: 'vigorous' });
    const trainings = [treino('2026-06-10T10:00:00.000Z', '2026-06-10T11:00:00.000Z')];
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: p, weightGrams: 80000, trainings }));
    const treinoKcal = (TRAINING_MET.vigorous.met - 1) * 80 * 1;
    const base = 1780 * 1.2; // 2136
    aprox(r.trainingNetKcal, treinoKcal);
    aprox(r.expenditure.min, base * 0.9 + treinoKcal * 0.75);
    aprox(r.expenditure.max, base * 1.1 + treinoKcal * 1.25);
  });

  it('soma vários treinos concluídos do dia', () => {
    const trainings = [
      treino('2026-06-10T10:00:00.000Z', '2026-06-10T10:30:00.000Z'),
      treino('2026-06-10T18:00:00.000Z', '2026-06-10T18:30:00.000Z'),
    ];
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings }));
    aprox(r.trainingNetKcal, (TRAINING_MET.moderate.met - 1) * 80 * 1);
  });

  it('conta 0 para treino sem duração (início = fim)', () => {
    const trainings = [treino('2026-06-10T10:00:00.000Z', '2026-06-10T10:00:00.000Z')];
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings }));
    expect(r.trainingNetKcal).toBe(0);
  });

  it('traz premissas para a tela', () => {
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings: [] }));
    expect(r.assumptions.length).toBeGreaterThan(0);
    for (const texto of r.assumptions) expect(texto.trim()).not.toBe('');
  });

  it('não traz texto nem valor de recomendação', () => {
    const trainings = [treino('2026-06-10T10:00:00.000Z', '2026-06-10T11:00:00.000Z')];
    const r = estimativaOk(estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings }));
    expect(JSON.stringify(r)).not.toMatch(RECOMENDACAO);
    expect(Object.keys(r).join(' ')).not.toMatch(/target|goal|recommend|deficit|suggest/i);
  });
});

describe('dailyBalance', () => {
  const DIA = '2026-06-10';
  const estimativa = (): DailyEnergyEstimate =>
    estimateDay({ localDate: DIA, profile: perfil(), weightGrams: 80000, trainings: [] });

  it('é a faixa ingestão − [máx, mín] do gasto', () => {
    const e = estimativaOk(estimativa());
    const r = dailyBalance(2000, e);
    expect(r.status).toBe('estimate');
    if (r.status !== 'estimate') return;
    // gasto = 2136 ± 10% ⇒ [1922,4 ; 2349,6] ⇒ balanço [−349,6 ; 77,6]
    aprox(r.balance.min, 2000 - e.expenditure.max);
    aprox(r.balance.max, 2000 - e.expenditure.min);
    aprox(r.balance.min, -349.6);
    aprox(r.balance.max, 77.6);
    expect(r.intakeKcal).toBe(2000);
    expect(r.modelVersion).toBe('energy-model@1');
  });

  it('sem refeição no dia ⇒ ingestão incompleta, sem números', () => {
    expect(dailyBalance(undefined, estimativa())).toEqual({ status: 'incomplete_intake' });
  });

  it('ingestão 0 registrada ainda é uma estimativa', () => {
    expect(dailyBalance(0, estimativa()).status).toBe('estimate');
  });

  it('repassa o que falta quando a estimativa não pôde ser feita', () => {
    const e = estimateDay({ localDate: DIA, profile: perfil(), weightGrams: undefined, trainings: [] });
    expect(dailyBalance(1800, e)).toEqual({ status: 'missing_inputs', missing: ['weight'] });
  });

  it('não traz texto nem valor de recomendação', () => {
    const r = dailyBalance(2000, estimativa());
    expect(JSON.stringify(r)).not.toMatch(RECOMENDACAO);
    expect(Object.keys(r).join(' ')).not.toMatch(/target|goal|recommend|deficit|suggest/i);
  });
});

describe('trainingSessionEnergy (D-E1, por segmentos)', () => {
  const KG = 80;
  const EX = 'agachamento';

  function serie(loggedAtUtc: string, extra: Partial<SetForEnergy> = {}): SetForEnergy {
    return { exerciseId: EX, reps: 10, isWarmup: false, loggedAtUtc, ...extra };
  }

  function sessao(
    sets: SetForEnergy[],
    opts: {
      secondsPerRep?: Record<string, number | undefined>;
      plannedRest?: Record<string, number | undefined>;
      e1rm?: Record<string, number | undefined>;
    } = {},
  ) {
    return trainingSessionEnergy({
      sets,
      secondsPerRepByExercise: opts.secondsPerRep ?? {},
      plannedRestSecondsByExercise: opts.plannedRest ?? {},
      bestE1rmGramsByExercise: opts.e1rm ?? {},
      weightKg: KG,
    });
  }

  function porTempo(loggedAtUtc: string, durationSeconds: number): SetForEnergy {
    return { exerciseId: 'prancha', durationSeconds, isWarmup: false, loggedAtUtc };
  }

  /** kcal líquidas de 1 h no MET dado, a 80 kg. */
  const umaHora = (met: number) => (met - 1) * KG;

  it('trabalho = reps × 3 s quando o exercício não define segundos por repetição', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z', { reps: 10 })]);
    expect(r.workSeconds).toBe(30);
  });

  it('usa os segundos por repetição do exercício', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z', { reps: 8 })], { secondsPerRep: { [EX]: 5 } });
    expect(r.workSeconds).toBe(40);
  });

  it('exercício por tempo usa a duração registrada', () => {
    const r = sessao([porTempo('2026-06-10T10:00:00.000Z', 45)]);
    expect(r.workSeconds).toBe(45);
  });

  it('descanso real = intervalo entre registros menos o trabalho da série seguinte', () => {
    // gap 120 s, trabalho da 2ª = 30 s ⇒ 90 s (limite 2 × 90 = 180)
    const r = sessao([serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:02:00.000Z')], {
      plannedRest: { [EX]: 90 },
    });
    expect(r.workSeconds).toBe(60);
    expect(r.restSeconds).toBe(90);
  });

  it('limita o descanso real a 2× o descanso planejado', () => {
    // gap 480 s − 30 s = 450 s ⇒ limitado a 180 s
    const r = sessao([serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:08:00.000Z')], {
      plannedRest: { [EX]: 90 },
    });
    expect(r.restSeconds).toBe(180);
  });

  it('soma o descanso de cada intervalo, cada um com seu limite', () => {
    const r = sessao(
      [serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:02:00.000Z'), serie('2026-06-10T10:10:00.000Z')],
      { plannedRest: { [EX]: 90 } },
    );
    expect(r.workSeconds).toBe(90);
    expect(r.restSeconds).toBe(90 + 180);
  });

  it('sem descanso planejado, limita o intervalo a 300 s', () => {
    const curto = sessao([serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:03:00.000Z')]);
    expect(curto.restSeconds).toBe(150);
    const longo = sessao([serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:20:00.000Z')]);
    expect(longo.restSeconds).toBe(300);
  });

  it('sem horários, usa o descanso planejado entre as séries', () => {
    const r = sessao([serie(''), serie(''), serie('')], { plannedRest: { [EX]: 120 } });
    expect(r.workSeconds).toBe(90);
    expect(r.restSeconds).toBe(240);
  });

  it('descanso nunca é negativo quando o intervalo é menor que o trabalho', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z'), serie('2026-06-10T10:00:10.000Z')], {
      plannedRest: { [EX]: 90 },
    });
    expect(r.restSeconds).toBe(0);
  });

  it('uma série só não tem descanso', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z')], { plannedRest: { [EX]: 90 } });
    expect(r.restSeconds).toBe(0);
  });

  it('ordena as séries pelo horário de registro', () => {
    const r = sessao([serie('2026-06-10T10:02:00.000Z'), serie('2026-06-10T10:00:00.000Z')], {
      plannedRest: { [EX]: 90 },
    });
    expect(r.restSeconds).toBe(90);
  });

  it('sessão sem séries dá zero em tudo', () => {
    const r = sessao([]);
    expect(r.workSeconds).toBe(0);
    expect(r.restSeconds).toBe(0);
    expect(r.volumeGramReps).toBe(0);
    expect(r.kcal.point).toBe(0);
    expect(r.modelVersion).toBe('energy-model@1');
  });

  describe('intensidade do trabalho (séries de 1 h: 10 reps × 360 s)', () => {
    const hora = { secondsPerRep: { [EX]: 360 } };

    it('aquecimento é leve, mesmo com RIR baixo', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { isWarmup: true, rir: 0 })], hora);
      aprox(r.kcal.point, umaHora(TRAINING_MET.light.met));
    });

    it('RIR 2 é vigoroso', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { rir: 2 })], hora);
      aprox(r.kcal.point, umaHora(TRAINING_MET.vigorous.met));
    });

    it('RIR 3 sem carga alta é moderado', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { rir: 3 })], hora);
      aprox(r.kcal.point, umaHora(TRAINING_MET.moderate.met));
    });

    it('carga de 80% do melhor e1RM é vigorosa', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { loadGrams: 80000 })], { ...hora, e1rm: { [EX]: 100000 } });
      aprox(r.kcal.point, umaHora(TRAINING_MET.vigorous.met));
    });

    it('carga de 79% do melhor e1RM é moderada', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { loadGrams: 79000 })], { ...hora, e1rm: { [EX]: 100000 } });
      aprox(r.kcal.point, umaHora(TRAINING_MET.moderate.met));
    });

    it('sem RIR e sem e1RM é moderado', () => {
      const r = sessao([serie('2026-06-10T11:00:00.000Z', { loadGrams: 100000 })], hora);
      aprox(r.kcal.point, umaHora(TRAINING_MET.moderate.met));
    });
  });

  it('descanso usa MET 1,5', () => {
    // 2 séries moderadas de 30 s; descanso de 1800 s (gap 1830 − 30, limite 2 × 1800)
    const r = sessao([serie('2026-06-10T10:00:00.000Z', { rir: 4 }), serie('2026-06-10T10:30:30.000Z', { rir: 4 })], {
      plannedRest: { [EX]: 1800 },
    });
    expect(r.restSeconds).toBe(1800);
    const trabalho = (TRAINING_MET.moderate.met - 1) * KG * (60 / 3600);
    const descanso = (MET_DESCANSO - 1) * KG * 0.5; // 20 kcal
    aprox(r.kcal.point, trabalho + descanso);
  });

  it('mostra a faixa de ±25% em torno do ponto', () => {
    const r = sessao([serie('2026-06-10T11:00:00.000Z', { rir: 3 })], { secondsPerRep: { [EX]: 360 } });
    aprox(r.kcal.min, r.kcal.point * 0.75);
    aprox(r.kcal.max, r.kcal.point * 1.25);
    aprox(r.kcal.point, 320);
  });

  it('volume soma carga × reps só das séries de trabalho', () => {
    const r = sessao([
      serie('2026-06-10T10:00:00.000Z', { isWarmup: true, loadGrams: 40000, reps: 10 }),
      serie('2026-06-10T10:02:00.000Z', { loadGrams: 80000, reps: 8 }),
      serie('2026-06-10T10:04:00.000Z', { loadGrams: 80000, reps: 6 }),
      porTempo('2026-06-10T10:06:00.000Z', 60),
    ]);
    expect(r.volumeGramReps).toBe(80000 * 8 + 80000 * 6);
  });

  it('aquecimento conta no tempo de trabalho', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z', { isWarmup: true, reps: 10 })]);
    expect(r.workSeconds).toBe(30);
  });

  it('traz a versão do modelo e nenhum texto de recomendação', () => {
    const r = sessao([serie('2026-06-10T10:00:00.000Z', { loadGrams: 60000 })]);
    expect(r.modelVersion).toBe('energy-model@1');
    expect(JSON.stringify(r)).not.toMatch(RECOMENDACAO);
  });
});
