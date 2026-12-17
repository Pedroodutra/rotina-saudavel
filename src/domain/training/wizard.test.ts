import { describe, expect, it } from 'vitest';
import type { Weekday } from '../types';
import { LOWER_BODY, UPPER_BODY, muscleGroupOf, type EquipmentKind, type MuscleGroup } from './muscle-groups';
import { closeTrainingOccurrence, initialQueueState, nextTrainingOccurrence } from './queue';
import type { ExerciseDefinition, PlanExercise } from './types';
import {
  DEFAULT_PRESCRIPTION,
  SUGGEST_PER_GROUP,
  buildPlanFromWizard,
  exercisesForGroups,
  splitLabels,
  suggestExercises,
  validateWizard,
  type WizardInput,
  type WizardWorkout,
} from './wizard';

/**
 * T-310 (H18, D3-7): assistente de treino no domínio.
 * - Passo 1: 2 a 7 vezes por semana e exatamente essa quantidade de dias marcados.
 * - Passo 2: divisão A…ABCDE (`splitLabels`).
 * - Passo 3: grupamentos por treino; Superiores/Inferiores expandem (abdômen à parte).
 * - Passo 4: `exercisesForGroups` só dos grupos escolhidos (com `muscleGroupOf`,
 *   não arquivados); "Sugerir" = os 2 primeiros por grupo, na ordem do catálogo,
 *   preferindo equipamentos diferentes, com o padrão 3 × 10, 90 s.
 * - `buildPlanFromWizard` monta um plano ativo comum; a fila começa no A.
 * Contratos inferidos: a sugestão segue a ordem dos grupos dados; `allowedWeekdays`
 * sai em ordem crescente; entrada inválida em `buildPlanFromWizard` ⇒ lança.
 */

const AGORA = '2026-12-17T12:00:00.000Z';
/** Segunda-feira. */
const SEGUNDA = '2026-12-21';
const SEG_A_SEX: Weekday[] = [1, 2, 3, 4, 5];

function ex(id: string, muscleGroup: MuscleGroup, equipmentKind: EquipmentKind, extra: Partial<ExerciseDefinition> = {}): ExerciseDefinition {
  return {
    id,
    name: id,
    instructions: '',
    primaryGroup: muscleGroup,
    equipment: equipmentKind,
    trackingMode: 'weight_reps',
    muscleGroup,
    equipmentKind,
    builtIn: true,
    ...extra,
  };
}

/** Exercício antigo (corte 1): sem `muscleGroup`/`equipmentKind`, só o texto livre. */
function antigo(id: string, primaryGroup: string, equipment: string): ExerciseDefinition {
  return { id, name: id, instructions: '', primaryGroup, equipment, trackingMode: 'weight_reps', builtIn: true };
}

const EQUIPAMENTOS: readonly EquipmentKind[] = ['free_weight', 'machine', 'cable', 'bodyweight', 'band'];
const TODOS_OS_GRUPOS: readonly MuscleGroup[] = [...UPPER_BODY, ...LOWER_BODY, 'abdomen'];

/**
 * Catálogo de teste (o domínio não importa src/data): 3 exercícios por grupo com
 * equipamentos alternados, mais 2 antigos de texto livre e 1 próprio sem grupo.
 */
const CATALOGO: readonly ExerciseDefinition[] = [
  ...TODOS_OS_GRUPOS.flatMap((g, i) =>
    [0, 1, 2].map((k) => ex(`${g}-${k + 1}`, g, EQUIPAMENTOS[(i + k) % EQUIPAMENTOS.length] ?? 'free_weight')),
  ),
  antigo('agachamento-goblet', 'pernas', 'halter'),
  antigo('stiff-barra', 'posterior de coxa', 'barra e anilhas'),
  { ...antigo('corrida-leve', 'cardio', 'nenhum'), trackingMode: 'duration_seconds' },
];

function padrao(exerciseId: string): PlanExercise {
  return { exerciseId, ...DEFAULT_PRESCRIPTION };
}

function treino(label: string, groups: MuscleGroup[], ids: string[]): WizardWorkout {
  return { label, groups, exercises: ids.map(padrao) };
}

function entrada(extra: Partial<WizardInput> = {}): WizardInput {
  return {
    timesPerWeek: 5,
    weekdays: [...SEG_A_SEX],
    splitSize: 3,
    workouts: [
      treino('A', ['peito', 'triceps'], ['cat-supino-reto-barra']),
      treino('B', ['costas', 'biceps'], ['remada-unilateral']),
      treino('C', [...LOWER_BODY], ['agachamento-goblet']),
    ],
    ...extra,
  };
}

/** Lança por uma regra de verdade, não pelo stub do andaime ("não implementado"). */
function lancaPelaRegra(fn: () => unknown): void {
  expect(fn).toThrow();
  expect(fn).not.toThrow(/não implementado/);
}

function idsDe(lista: readonly ExerciseDefinition[] | undefined): string[] {
  return (lista ?? []).map((e) => e.id);
}

describe('splitLabels', () => {
  it('A = um treino', () => {
    expect(splitLabels(1)).toEqual(['A']);
  });

  it('AB = dois treinos', () => {
    expect(splitLabels(2)).toEqual(['A', 'B']);
  });

  it('ABC = três treinos', () => {
    expect(splitLabels(3)).toEqual(['A', 'B', 'C']);
  });

  it('ABCDE = cinco treinos', () => {
    expect(splitLabels(5)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
});

describe('validateWizard: passo 1 (vezes por semana e dias)', () => {
  it('5 vezes com seg a sex marcados é válido', () => {
    expect(validateWizard(entrada(), 'schedule')).toEqual({ ok: true });
  });

  it('2 vezes (o mínimo) com 2 dias é válido', () => {
    expect(validateWizard(entrada({ timesPerWeek: 2, weekdays: [1, 4] }), 'schedule')).toEqual({ ok: true });
  });

  it('7 vezes (o máximo) com todos os dias é válido', () => {
    expect(validateWizard(entrada({ timesPerWeek: 7, weekdays: [0, 1, 2, 3, 4, 5, 6] }), 'schedule')).toEqual({ ok: true });
  });

  it('1 vez por semana é inválido (mínimo 2)', () => {
    expect(validateWizard(entrada({ timesPerWeek: 1, weekdays: [1] }), 'schedule').ok).toBe(false);
  });

  it('8 vezes por semana é inválido (máximo 7)', () => {
    expect(validateWizard(entrada({ timesPerWeek: 8, weekdays: [0, 1, 2, 3, 4, 5, 6] }), 'schedule').ok).toBe(false);
  });

  it('5 vezes com só 4 dias marcados é inválido', () => {
    expect(validateWizard(entrada({ weekdays: [1, 2, 3, 4] }), 'schedule').ok).toBe(false);
  });

  it('3 vezes com 4 dias marcados é inválido', () => {
    expect(validateWizard(entrada({ timesPerWeek: 3, weekdays: [1, 2, 3, 4] }), 'schedule').ok).toBe(false);
  });

  it('o erro vem com uma mensagem para mostrar ao lado do campo', () => {
    const r = validateWizard(entrada({ weekdays: [1, 2] }), 'schedule');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ').trim().length).toBeGreaterThan(0);
  });
});

describe('validateWizard: passos 3 e 4 (grupos e exercícios por treino)', () => {
  it('treino sem nenhum grupo é inválido no passo dos grupos', () => {
    const workouts = [treino('A', [], ['x']), treino('B', ['costas'], ['y']), treino('C', ['quadriceps'], ['z'])];
    expect(validateWizard(entrada({ workouts }), 'groups').ok).toBe(false);
  });

  it('todos os treinos com grupo é válido no passo dos grupos', () => {
    expect(validateWizard(entrada(), 'groups')).toEqual({ ok: true });
  });

  it('treino sem nenhum exercício é inválido no passo dos exercícios', () => {
    const workouts = [treino('A', ['peito'], []), treino('B', ['costas'], ['y']), treino('C', ['quadriceps'], ['z'])];
    expect(validateWizard(entrada({ workouts }), 'exercises').ok).toBe(false);
  });

  it('"all" junta os passos: entrada completa é válida', () => {
    expect(validateWizard(entrada(), 'all')).toEqual({ ok: true });
  });

  it('"all" recusa dias errados mesmo com os treinos completos', () => {
    expect(validateWizard(entrada({ weekdays: [1, 2, 3] }), 'all').ok).toBe(false);
  });

  it('"all" recusa um treino sem exercício', () => {
    const workouts = [treino('A', ['peito'], ['x']), treino('B', ['costas'], []), treino('C', ['quadriceps'], ['z'])];
    expect(validateWizard(entrada({ workouts }), 'all').ok).toBe(false);
  });
});

describe('Superiores e Inferiores', () => {
  it('a lista de Superiores não traz exercício de perna nem de abdômen', () => {
    const lista = exercisesForGroups(CATALOGO, UPPER_BODY);
    const grupos = Object.keys(lista).sort();
    expect(grupos).toEqual(['biceps', 'costas', 'ombros', 'peito', 'triceps']);
    for (const e of Object.values(lista).flat()) {
      expect(UPPER_BODY).toContain(muscleGroupOf(e));
    }
  });

  it('a lista de Inferiores não traz exercício de abdômen', () => {
    const todos = Object.values(exercisesForGroups(CATALOGO, LOWER_BODY)).flat();
    expect(todos.length).toBeGreaterThan(0);
    expect(todos.some((e) => muscleGroupOf(e) === 'abdomen')).toBe(false);
  });
});

describe('exercisesForGroups', () => {
  it('aceite H18: com Peito e Tríceps, mostra só exercícios de peito e de tríceps', () => {
    const lista = exercisesForGroups(CATALOGO, ['peito', 'triceps']);
    expect(Object.keys(lista).sort()).toEqual(['peito', 'triceps']);
    expect((lista.peito ?? []).length).toBeGreaterThan(0);
    expect((lista.triceps ?? []).length).toBeGreaterThan(0);
    for (const e of lista.peito ?? []) expect(muscleGroupOf(e)).toBe('peito');
    for (const e of lista.triceps ?? []) expect(muscleGroupOf(e)).toBe('triceps');
  });

  it('traz todos os exercícios do catálogo daquele grupo', () => {
    const esperado = CATALOGO.filter((e) => muscleGroupOf(e) === 'peito').map((e) => e.id).sort();
    expect(idsDe(exercisesForGroups(CATALOGO, ['peito']).peito).sort()).toEqual(esperado);
  });

  it('classifica os exercícios antigos pelo texto livre (pernas ⇒ quadríceps)', () => {
    expect(idsDe(exercisesForGroups(CATALOGO, ['quadriceps']).quadriceps)).toContain('agachamento-goblet');
    expect(idsDe(exercisesForGroups(CATALOGO, ['posteriores']).posteriores)).toContain('stiff-barra');
  });

  it('não traz exercício arquivado', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('p2', 'peito', 'machine', { archivedAt: AGORA })];
    expect(idsDe(exercisesForGroups(catalogo, ['peito']).peito)).toEqual(['p1']);
  });

  it('exercício próprio sem grupo conhecido não aparece em nenhum grupo', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), antigo('cardio', 'cardio', 'nenhum')];
    const todos = Object.values(exercisesForGroups(catalogo, [...UPPER_BODY, ...LOWER_BODY, 'abdomen'])).flat();
    expect(todos.map((e) => e.id)).toEqual(['p1']);
  });

  it('sem grupos escolhidos, não traz nada', () => {
    expect(Object.values(exercisesForGroups(CATALOGO, [])).flat()).toEqual([]);
  });

  it('grupo escolhido sem exercícios no catálogo fica vazio (ou ausente)', () => {
    const r = exercisesForGroups([ex('p1', 'peito', 'free_weight')], ['peito', 'panturrilha']);
    expect(r.panturrilha ?? []).toEqual([]);
  });
});

describe('suggestExercises ("Sugerir")', () => {
  it('põe no máximo 2 por grupo', () => {
    expect(SUGGEST_PER_GROUP).toBe(2);
    const s = suggestExercises(CATALOGO, ['peito', 'triceps']);
    const porGrupo = new Map<string, number>();
    for (const p of s) {
      const e = CATALOGO.find((c) => c.id === p.exerciseId);
      const g = e ? muscleGroupOf(e) : undefined;
      porGrupo.set(String(g), (porGrupo.get(String(g)) ?? 0) + 1);
    }
    expect(porGrupo.get('peito')).toBe(2);
    expect(porGrupo.get('triceps')).toBe(2);
    expect(s).toHaveLength(4);
  });

  it('só sugere exercícios dos grupos escolhidos', () => {
    for (const p of suggestExercises(CATALOGO, ['costas', 'biceps'])) {
      const e = CATALOGO.find((c) => c.id === p.exerciseId);
      expect(e && muscleGroupOf(e), p.exerciseId).toMatch(/^(costas|biceps)$/);
    }
  });

  it('é determinístico: a mesma entrada dá a mesma sugestão', () => {
    expect(suggestExercises(CATALOGO, [...LOWER_BODY])).toEqual(suggestExercises(CATALOGO, [...LOWER_BODY]));
  });

  it('cada exercício sugerido vem com o padrão 3 × 10, 90 s', () => {
    for (const p of suggestExercises(CATALOGO, ['ombros'])) {
      expect(p).toEqual({ exerciseId: p.exerciseId, plannedSets: 3, repMin: 10, repMax: 10, restSeconds: 90 });
    }
  });

  it('pega os 2 primeiros do grupo, na ordem do catálogo, quando os equipamentos já são diferentes', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('p2', 'peito', 'machine'), ex('p3', 'peito', 'cable')];
    expect(suggestExercises(catalogo, ['peito']).map((p) => p.exerciseId)).toEqual(['p1', 'p2']);
  });

  it('prefere equipamentos diferentes: pula o 2º de mesmo equipamento', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('p2', 'peito', 'free_weight'), ex('p3', 'peito', 'machine')];
    expect(suggestExercises(catalogo, ['peito']).map((p) => p.exerciseId)).toEqual(['p1', 'p3']);
  });

  it('com todos do mesmo equipamento, pega os 2 primeiros', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('p2', 'peito', 'free_weight'), ex('p3', 'peito', 'free_weight')];
    expect(suggestExercises(catalogo, ['peito']).map((p) => p.exerciseId)).toEqual(['p1', 'p2']);
  });

  it('grupo com um único exercício ⇒ sugere só ele', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('t1', 'triceps', 'cable')];
    expect(suggestExercises(catalogo, ['triceps']).map((p) => p.exerciseId)).toEqual(['t1']);
  });

  it('não sugere exercício arquivado', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight', { archivedAt: AGORA }), ex('p2', 'peito', 'machine')];
    expect(suggestExercises(catalogo, ['peito']).map((p) => p.exerciseId)).toEqual(['p2']);
  });

  it('segue a ordem dos grupos dados', () => {
    const catalogo = [ex('p1', 'peito', 'free_weight'), ex('t1', 'triceps', 'cable')];
    expect(suggestExercises(catalogo, ['triceps', 'peito']).map((p) => p.exerciseId)).toEqual(['t1', 'p1']);
  });

  it('não repete exercício', () => {
    const ids = suggestExercises(CATALOGO, [...UPPER_BODY, ...LOWER_BODY, 'abdomen']).map((p) => p.exerciseId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('buildPlanFromWizard', () => {
  it('monta um plano ativo, revisão 1, com o id dado e um nome', () => {
    const plano = buildPlanFromWizard(entrada(), 'plano-assistente', AGORA);
    expect(plano.id).toBe('plano-assistente');
    expect(plano.isActive).toBe(true);
    expect(plano.revision).toBe(1);
    expect(plano.name.trim().length).toBeGreaterThan(0);
  });

  it('dias A, B e C na ordem, com ids únicos', () => {
    const plano = buildPlanFromWizard(entrada(), 'p', AGORA);
    expect(plano.days.map((d) => d.label)).toEqual(['A', 'B', 'C']);
    expect(new Set(plano.days.map((d) => d.id)).size).toBe(3);
  });

  it('cada dia leva os exercícios escolhidos para aquele treino, com a prescrição', () => {
    const plano = buildPlanFromWizard(entrada(), 'p', AGORA);
    expect(plano.days[0]?.exercises).toEqual([padrao('cat-supino-reto-barra')]);
    expect(plano.days[1]?.exercises).toEqual([padrao('remada-unilateral')]);
    expect(plano.days[2]?.exercises).toEqual([padrao('agachamento-goblet')]);
  });

  it('a prescrição ajustada pela pessoa é mantida', () => {
    const ajustado: PlanExercise = { exerciseId: 'x', plannedSets: 4, repMin: 8, repMax: 12, restSeconds: 120 };
    const workouts = [{ label: 'A', groups: ['peito'] as MuscleGroup[], exercises: [ajustado] }];
    const plano = buildPlanFromWizard(entrada({ timesPerWeek: 2, weekdays: [1, 4], splitSize: 1, workouts }), 'p', AGORA);
    expect(plano.days[0]?.exercises).toEqual([ajustado]);
  });

  it('allowedWeekdays = os dias marcados', () => {
    expect(buildPlanFromWizard(entrada(), 'p', AGORA).allowedWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('allowedWeekdays sai em ordem crescente, mesmo marcados fora de ordem', () => {
    expect(buildPlanFromWizard(entrada({ weekdays: [5, 1, 3, 2, 4] }), 'p', AGORA).allowedWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('entrada inválida (dias a menos) ⇒ lança', () => {
    lancaPelaRegra(() => buildPlanFromWizard(entrada({ weekdays: [1, 2] }), 'p', AGORA));
  });

  it('entrada inválida (treino sem exercício) ⇒ lança', () => {
    const workouts = [treino('A', ['peito'], []), treino('B', ['costas'], ['y']), treino('C', ['quadriceps'], ['z'])];
    lancaPelaRegra(() => buildPlanFromWizard(entrada({ workouts }), 'p', AGORA));
  });

  it('não muda a entrada', () => {
    const e = entrada();
    const copia = structuredClone(e);
    buildPlanFromWizard(e, 'p', AGORA);
    expect(e).toEqual(copia);
  });
});

describe('aceite H18: 5× seg–sex, ABC, A = peito + tríceps', () => {
  function montar(): ReturnType<typeof buildPlanFromWizard> {
    const listaA = exercisesForGroups(CATALOGO, ['peito', 'triceps']);
    const escolhidosA = [...(listaA.peito ?? []).slice(0, 2), ...(listaA.triceps ?? []).slice(0, 1)].map((e) => padrao(e.id));
    const input: WizardInput = {
      timesPerWeek: 5,
      weekdays: [...SEG_A_SEX],
      splitSize: 3,
      workouts: [
        { label: 'A', groups: ['peito', 'triceps'], exercises: escolhidosA },
        { label: 'B', groups: ['costas', 'biceps'], exercises: suggestExercises(CATALOGO, ['costas', 'biceps']) },
        { label: 'C', groups: [...LOWER_BODY], exercises: suggestExercises(CATALOGO, [...LOWER_BODY]) },
      ],
    };
    expect(validateWizard(input, 'all')).toEqual({ ok: true });
    return buildPlanFromWizard(input, 'plano-h18', AGORA);
  }

  it('o plano tem A, B e C em seg–sex', () => {
    const plano = montar();
    expect(plano.days.map((d) => d.label)).toEqual(['A', 'B', 'C']);
    expect(plano.allowedWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('o A só tem exercícios de peito e tríceps', () => {
    const plano = montar();
    for (const p of plano.days[0]?.exercises ?? []) {
      const e = CATALOGO.find((c) => c.id === p.exerciseId);
      expect(e && muscleGroupOf(e), p.exerciseId).toMatch(/^(peito|triceps)$/);
    }
    expect(plano.days[0]?.exercises).toHaveLength(3);
  });

  it('a fila do plano começa no A', () => {
    const plano = montar();
    expect(nextTrainingOccurrence(plano, initialQueueState(plano), SEGUNDA)?.dayLabel).toBe('A');
  });

  it('ao confirmar cada treino, a sequência da semana é A, B, C, A, B', () => {
    const plano = montar();
    let estado = initialQueueState(plano);
    const labels: string[] = [];
    for (let i = 0; i < 5; i++) {
      const occ = nextTrainingOccurrence(plano, estado, SEGUNDA);
      if (!occ) throw new Error('sem ocorrência');
      labels.push(occ.dayLabel);
      estado = closeTrainingOccurrence(plano, estado, occ.occurrenceKey, 'completed');
    }
    expect(labels).toEqual(['A', 'B', 'C', 'A', 'B']);
  });

  it('sem confirmar, o A continua sendo o próximo no dia seguinte', () => {
    const plano = montar();
    const estado = initialQueueState(plano);
    expect(nextTrainingOccurrence(plano, estado, '2026-12-22')?.dayLabel).toBe('A');
  });
});
