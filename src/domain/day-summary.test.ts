import { describe, expect, it } from 'vitest';
import { buildDaySummary, type DaySummary, type DaySummaryInput, type DaySummaryItem } from './day-summary';
import type { EffectiveMeal, MealSchedule } from './meal-schedule';
import type { MealType } from './nutrition';
import type { IsoUtc, LocalDate, LocalTime, TimeZoneId } from './types';

/**
 * T-319 (H23, D3-15): resumo do dia ("o que falta hoje"). Só descreve, nunca cobra.
 * Contrato de textos assumido (pt-BR, milhar com ponto):
 * - Água: "Água 1.250/2.000 ml" (feito quando total ≥ meta); sem meta, "Água 1.250 ml"
 *   e a água nunca entra em "Faltam".
 * - Refeições: "Refeições 2 de 4" (feito quando todas comidas). Refeição juntada a
 *   outra não conta no total (os itens foram para a outra). Sem refeições, sem item.
 * - Cada refeição adiada ganha um item próprio, com o horário NOVO (`dueAtUtc`, no
 *   fuso da ocorrência), nunca o do plano: "Almoço · 13:00"; adiada para o fim de um
 *   treino ainda em andamento (sem horário): "Almoço · depois do treino".
 * - Remédios: "Remédios 1 de 2"; nenhum planejado ⇒ sem item.
 * - Treino: "Treino A pendente" / "Treino A feito"; `null` ⇒ sem item.
 * - `pendingLine`: "Faltam: " + partes separadas por " · ", na ordem água, refeições
 *   pendentes (nome exibido em minúsculas, na ordem do dia), remédios ("1 remédio",
 *   "2 remédios"), treino ("treino A"). Nada faltando ⇒ `undefined`.
 */

const SP: TimeZoneId = 'America/Sao_Paulo';
const DIA: LocalDate = '2026-12-17';

/** Hora local de São Paulo (UTC−3) em 17/12/2026 → UTC. */
function sp(hhmm: LocalTime): IsoUtc {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 17, (h ?? 0) + 3, m ?? 0)).toISOString();
}

type Estado = EffectiveMeal['state'];

function refeicao(
  label: string,
  mealType: MealType,
  hora: LocalTime,
  estado: Estado = 'pending',
  extra: Partial<Pick<EffectiveMeal, 'dueAtUtc' | 'displayLabel' | 'afterWorkout'>> = {},
): EffectiveMeal {
  const schedule: MealSchedule = {
    id: `ms-${label}`,
    recurrencePlanId: `rp-${label}`,
    mealType,
    label,
    plannedItems: [],
    remindersMinutesBefore: [15, 5, 0],
    createdAtUtc: '2026-12-01T10:00:00.000Z',
    updatedAtUtc: '2026-12-01T10:00:00.000Z',
  };
  return {
    schedule,
    occurrence: {
      planId: schedule.recurrencePlanId,
      moduleType: 'meal',
      occurrenceKey: `rp-${label}#${DIA}T${hora}`,
      localDate: DIA,
      localTime: hora,
      resolvedLocalTime: hora,
      scheduledAtUtc: sp(hora),
      timeZoneId: SP,
    },
    dueAtUtc: sp(hora),
    displayLabel: label,
    items: [],
    state: estado,
    afterWorkout: false,
    ...extra,
  };
}

const CAFE = (e: Estado = 'eaten') => refeicao('Café da manhã', 'breakfast', '07:00', e);
const ALMOCO = (e: Estado = 'eaten') => refeicao('Almoço', 'lunch', '12:30', e);
const LANCHE = (e: Estado = 'pending') => refeicao('Lanche', 'snack', '16:00', e);
const JANTAR = (e: Estado = 'pending') => refeicao('Jantar', 'dinner', '20:00', e);

function entrada(extra: Partial<DaySummaryInput> = {}): DaySummaryInput {
  return {
    date: DIA,
    water: { totalMl: 1_250, goalMl: 2_000 },
    meals: [CAFE(), ALMOCO(), LANCHE(), JANTAR()],
    medications: { done: 1, planned: 2 },
    training: { label: 'A', done: false },
    ...extra,
  };
}

function rotulos(s: DaySummary): string[] {
  return s.items.map((i) => i.label);
}

function itemDe(s: DaySummary, target: DaySummaryItem['target'], rotulo: RegExp): DaySummaryItem {
  const item = s.items.find((i) => i.target === target && rotulo.test(i.label));
  if (!item) throw new Error(`sem item ${target} ${String(rotulo)} em ${JSON.stringify(rotulos(s))}`);
  return item;
}

describe('buildDaySummary: itens do painel', () => {
  it('água: "Água 1.250/2.000 ml", pendente', () => {
    expect(itemDe(buildDaySummary(entrada()), 'water', /água/i)).toEqual({ target: 'water', label: 'Água 1.250/2.000 ml', done: false });
  });

  it('água na meta ⇒ feito', () => {
    expect(itemDe(buildDaySummary(entrada({ water: { totalMl: 2_000, goalMl: 2_000 } })), 'water', /água/i).done).toBe(true);
  });

  it('água acima da meta ⇒ feito, com o total real', () => {
    expect(itemDe(buildDaySummary(entrada({ water: { totalMl: 2_300, goalMl: 2_000 } })), 'water', /água/i)).toEqual({
      target: 'water',
      label: 'Água 2.300/2.000 ml',
      done: true,
    });
  });

  it('água sem meta: só o total', () => {
    expect(itemDe(buildDaySummary(entrada({ water: { totalMl: 1_250 } })), 'water', /água/i).label).toBe('Água 1.250 ml');
  });

  it('refeições: "Refeições 2 de 4", pendente', () => {
    expect(itemDe(buildDaySummary(entrada()), 'nutrition', /^refeições/i)).toEqual({ target: 'nutrition', label: 'Refeições 2 de 4', done: false });
  });

  it('todas as refeições comidas ⇒ feito', () => {
    const s = buildDaySummary(entrada({ meals: [CAFE(), ALMOCO(), LANCHE('eaten'), JANTAR('eaten')] }));
    expect(itemDe(s, 'nutrition', /^refeições/i)).toMatchObject({ label: 'Refeições 4 de 4', done: true });
  });

  it('refeição juntada à próxima não conta no total ("Refeições 2 de 3")', () => {
    const jantarComLanche = refeicao('Jantar', 'dinner', '20:00', 'pending', { displayLabel: 'Jantar (com lanche)' });
    const s = buildDaySummary(entrada({ meals: [CAFE(), ALMOCO(), LANCHE('merged'), jantarComLanche] }));
    expect(itemDe(s, 'nutrition', /^refeições/i).label).toBe('Refeições 2 de 3');
  });

  it('sem refeições com horário, não há item de refeições', () => {
    expect(buildDaySummary(entrada({ meals: [] })).items.filter((i) => i.target === 'nutrition')).toEqual([]);
  });

  it('remédios: "Remédios 1 de 2", pendente', () => {
    expect(itemDe(buildDaySummary(entrada()), 'medications', /remédios/i)).toEqual({ target: 'medications', label: 'Remédios 1 de 2', done: false });
  });

  it('remédios todos tomados ⇒ feito', () => {
    expect(itemDe(buildDaySummary(entrada({ medications: { done: 2, planned: 2 } })), 'medications', /remédios/i).done).toBe(true);
  });

  it('nenhum remédio planejado ⇒ sem item de remédios', () => {
    expect(buildDaySummary(entrada({ medications: { done: 0, planned: 0 } })).items.filter((i) => i.target === 'medications')).toEqual([]);
  });

  it('treino: "Treino A pendente"', () => {
    expect(itemDe(buildDaySummary(entrada()), 'training', /treino/i)).toEqual({ target: 'training', label: 'Treino A pendente', done: false });
  });

  it('treino feito: "Treino A feito"', () => {
    expect(itemDe(buildDaySummary(entrada({ training: { label: 'A', done: true } })), 'training', /treino/i)).toEqual({
      target: 'training',
      label: 'Treino A feito',
      done: true,
    });
  });

  it('sem treino no dia ⇒ sem item de treino', () => {
    expect(buildDaySummary(entrada({ training: null })).items.filter((i) => i.target === 'training')).toEqual([]);
  });

  it('a ordem dos itens é água, refeições, remédios, treino', () => {
    expect(buildDaySummary(entrada()).items.map((i) => i.target)).toEqual(['water', 'nutrition', 'medications', 'training']);
  });
});

describe('buildDaySummary: refeição adiada mostra o horário novo (dueAtUtc)', () => {
  it('aceite H23: almoço para depois do treino em andamento ⇒ "Almoço · depois do treino"', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: undefined, afterWorkout: true });
    const s = buildDaySummary(entrada({ meals: [CAFE(), almoco, LANCHE(), JANTAR()] }));
    expect(itemDe(s, 'nutrition', /^almoço/i)).toEqual({ target: 'nutrition', label: 'Almoço · depois do treino', done: false });
  });

  it('almoço das 12:30 adiado para 13:00 ⇒ "Almoço · 13:00"', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: sp('13:00') });
    const s = buildDaySummary(entrada({ meals: [CAFE(), almoco, LANCHE(), JANTAR()] }));
    expect(itemDe(s, 'nutrition', /^almoço/i).label).toBe('Almoço · 13:00');
  });

  it('o horário do plano (12:30) não aparece no item da refeição adiada', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: sp('13:30') });
    const s = buildDaySummary(entrada({ meals: [CAFE(), almoco, LANCHE(), JANTAR()] }));
    expect(rotulos(s).join(' | ')).not.toContain('12:30');
  });

  it('o horário novo usa o fuso da ocorrência (16:00 UTC = 13:00 em São Paulo)', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: '2026-12-17T16:00:00.000Z' });
    const s = buildDaySummary(entrada({ meals: [almoco] }));
    expect(itemDe(s, 'nutrition', /^almoço/i).label).toBe('Almoço · 13:00');
  });

  it('a refeição adiada continua contando como pendente em "Refeições 2 de 4"', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: sp('13:00') });
    const s = buildDaySummary(entrada({ meals: [CAFE(), almoco, LANCHE('eaten'), JANTAR()] }));
    expect(itemDe(s, 'nutrition', /^refeições/i).label).toBe('Refeições 2 de 4');
  });

  it('refeição só pendente (não adiada) não ganha item próprio', () => {
    const s = buildDaySummary(entrada());
    expect(s.items.filter((i) => i.target === 'nutrition').map((i) => i.label)).toEqual(['Refeições 2 de 4']);
  });
});

describe('buildDaySummary: linha "Faltam"', () => {
  it('aceite H23: "Faltam: 750 ml de água · jantar · treino A"', () => {
    const s = buildDaySummary(entrada({ meals: [CAFE(), ALMOCO(), LANCHE('eaten'), JANTAR()], medications: { done: 2, planned: 2 } }));
    expect(s.pendingLine).toBe('Faltam: 750 ml de água · jantar · treino A');
  });

  it('refeições pendentes em ordem e em minúsculas', () => {
    const s = buildDaySummary(entrada({ water: { totalMl: 2_000, goalMl: 2_000 }, medications: { done: 2, planned: 2 }, training: null }));
    expect(s.pendingLine).toBe('Faltam: lanche · jantar');
  });

  it('refeição juntada aparece pelo nome exibido: "jantar (com lanche)"', () => {
    const jantarComLanche = refeicao('Jantar', 'dinner', '20:00', 'pending', { displayLabel: 'Jantar (com lanche)' });
    const s = buildDaySummary(
      entrada({ water: { totalMl: 2_000, goalMl: 2_000 }, meals: [CAFE(), ALMOCO(), LANCHE('merged'), jantarComLanche], medications: { done: 2, planned: 2 }, training: null }),
    );
    expect(s.pendingLine).toBe('Faltam: jantar (com lanche)');
  });

  it('refeição adiada continua em "Faltam"', () => {
    const almoco = refeicao('Almoço', 'lunch', '12:30', 'postponed', { dueAtUtc: undefined, afterWorkout: true });
    const s = buildDaySummary(
      entrada({ water: { totalMl: 2_000, goalMl: 2_000 }, meals: [CAFE(), almoco, LANCHE('eaten'), JANTAR('eaten')], medications: { done: 2, planned: 2 }, training: null }),
    );
    expect(s.pendingLine).toBe('Faltam: almoço');
  });

  it('um remédio pendente: "1 remédio"', () => {
    const s = buildDaySummary(entrada({ water: { totalMl: 2_000, goalMl: 2_000 }, meals: [], training: null }));
    expect(s.pendingLine).toBe('Faltam: 1 remédio');
  });

  it('dois remédios pendentes: "2 remédios"', () => {
    const s = buildDaySummary(entrada({ water: { totalMl: 2_000, goalMl: 2_000 }, meals: [], medications: { done: 0, planned: 2 }, training: null }));
    expect(s.pendingLine).toBe('Faltam: 2 remédios');
  });

  it('água sem meta não entra em "Faltam"', () => {
    const s = buildDaySummary(entrada({ water: { totalMl: 0 }, meals: [], medications: { done: 0, planned: 0 }, training: null }));
    expect(s.pendingLine).toBeUndefined();
  });

  it('nada faltando ⇒ undefined', () => {
    const s = buildDaySummary(
      entrada({
        water: { totalMl: 2_000, goalMl: 2_000 },
        meals: [CAFE(), ALMOCO(), LANCHE('eaten'), JANTAR('eaten')],
        medications: { done: 2, planned: 2 },
        training: { label: 'A', done: true },
      }),
    );
    expect(s.pendingLine).toBeUndefined();
  });

  it('dia sem nada configurado ⇒ sem itens além da água e sem "Faltam"', () => {
    const s = buildDaySummary({ date: DIA, water: { totalMl: 0 }, meals: [], medications: { done: 0, planned: 0 }, training: null });
    expect(s.items.map((i) => i.target)).toEqual(['water']);
    expect(s.pendingLine).toBeUndefined();
  });
});

describe('buildDaySummary: tom (sem cobrança, sem culpa)', () => {
  const CULPA = /atras|esquec|perd|falh|culpa|deveria|precisa|não fez|nao fez|ruim|!/i;

  it('nenhum texto do resumo cobra ou culpa, mesmo com tudo pendente', () => {
    const s = buildDaySummary(
      entrada({
        water: { totalMl: 0, goalMl: 2_000 },
        meals: [CAFE('pending'), ALMOCO('pending'), LANCHE(), JANTAR()],
        medications: { done: 0, planned: 2 },
      }),
    );
    for (const texto of [...rotulos(s), s.pendingLine ?? '']) expect(texto).not.toMatch(CULPA);
  });
});
