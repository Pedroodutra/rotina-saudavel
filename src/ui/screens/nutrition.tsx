import { formatInTimeZone } from 'date-fns-tz';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { MealWithItems } from '../../data/repositories/nutrition-repo';
import { portionToGramsMilli, type CatalogFood, type Portion } from '../../domain/food-catalog';
import {
  MEAL_TYPES,
  ZERO_NUTRIENTS,
  validateDietGoals,
  validateName,
  type DietGoals,
  type Food,
  type MealRecord,
  type MealTemplate,
  type MealType,
  type Nutrients,
} from '../../domain/nutrition';
import { dayNumberToLocalDate, deviceTimeZone, localDateToDayNumber, localDateWeekday, utcToLocalDate } from '../../domain/time';
import type { LocalDate, RecurrencePlan } from '../../domain/types';
import type { EffectiveMeal, MealSchedule } from '../../domain/meal-schedule';
import {
  FoodForm,
  formatGrams,
  formatKcal,
  formatMilli,
  formatQuantity,
  parseDecimalMilli,
  type NewFood,
} from '../components/food-form';
import { FoodSearch } from '../components/food-search';
import { MEAL_LABELS, MealScheduleForm, WEEKDAYS } from '../components/meal-schedule-form';
import { PortionPicker } from '../components/portion-picker';
import type { ScreenProps } from '../tabs';
import './health.css';
import './nutrition.css';

function mealTitle(meal: Pick<MealRecord, 'mealType' | 'customName'>): string {
  return meal.mealType === 'other' && meal.customName ? meal.customName : MEAL_LABELS[meal.mealType];
}

function today(): LocalDate {
  return utcToLocalDate(new Date().toISOString(), deviceTimeZone());
}

/** Segunda a domingo da semana que contém `date`. */
function weekOf(date: LocalDate): { from: LocalDate; to: LocalDate } {
  const day = localDateToDayNumber(date);
  const monday = day - ((localDateWeekday(date) + 6) % 7);
  return { from: dayNumberToLocalDate(monday), to: dayNumberToLocalDate(monday + 6) };
}

function shortDate(date: LocalDate): string {
  const [, m, d] = date.split('-');
  return `${d}/${m}`;
}

function sum(totals: Record<LocalDate, Nutrients>): Nutrients {
  return Object.values(totals).reduce<Nutrients>(
    (acc, n) => ({
      energyMilliKcal: acc.energyMilliKcal + n.energyMilliKcal,
      proteinMg: acc.proteinMg + n.proteinMg,
      carbsMg: acc.carbsMg + n.carbsMg,
      fatMg: acc.fatMg + n.fatMg,
    }),
    { ...ZERO_NUTRIENTS },
  );
}

interface Loaded {
  date: LocalDate;
  week: { from: LocalDate; to: LocalDate };
  foods: Food[];
  meals: MealWithItems[];
  dayTotals: Nutrients;
  weekTotals: Nutrients;
  templates: MealTemplate[];
  goals?: DietGoals;
  dayComplete: boolean;
}

async function loadNutrition(data: DataLayer): Promise<Loaded> {
  const date = today();
  const week = weekOf(date);
  const repo = data.nutrition;
  const [foods, meals, weekByDay, templates, goals, complete] = await Promise.all([
    repo.listFoods(),
    repo.mealsOn(date),
    repo.totalsBetween(week.from, week.to),
    repo.listTemplates(),
    repo.getGoals(),
    repo.completeDays(date, date),
  ]);
  const loaded: Loaded = {
    date,
    week,
    foods,
    meals,
    dayTotals: weekByDay[date] ?? { ...ZERO_NUTRIENTS },
    weekTotals: sum(weekByDay),
    templates,
    dayComplete: complete.includes(date),
  };
  if (goals) loaded.goals = goals;
  return loaded;
}

// ---------- Metas ----------

type GoalField = 'dailyEnergyKcal' | 'dailyProteinG' | 'dailyCarbsG' | 'dailyFatG';
type GoalsForm = Record<GoalField, string>;

const EMPTY_GOALS: GoalsForm = { dailyEnergyKcal: '', dailyProteinG: '', dailyCarbsG: '', dailyFatG: '' };

const GOAL_FIELDS: ReadonlyArray<{ field: GoalField; label: string; id: string; message: RegExp }> = [
  { field: 'dailyEnergyKcal', label: 'Meta de kcal por dia', id: 'meta-kcal', message: /meta de kcal/i },
  { field: 'dailyProteinG', label: 'Meta de proteína por dia (g)', id: 'meta-proteina', message: /meta de proteína/i },
  { field: 'dailyCarbsG', label: 'Meta de carboidrato por dia (g)', id: 'meta-carboidrato', message: /meta de carboidrato/i },
  { field: 'dailyFatG', label: 'Meta de gordura por dia (g)', id: 'meta-gordura', message: /meta de gordura/i },
];

function goalsToForm(goals: DietGoals | undefined): GoalsForm {
  const form = { ...EMPTY_GOALS };
  for (const { field } of GOAL_FIELDS) {
    const value = goals?.[field];
    if (value !== undefined) form[field] = String(value);
  }
  return form;
}

function readGoals(form: GoalsForm): Omit<DietGoals, 'id' | 'updatedAtUtc'> {
  const goals: Omit<DietGoals, 'id' | 'updatedAtUtc'> = {};
  for (const { field } of GOAL_FIELDS) {
    const text = form[field].trim();
    if (text !== '') goals[field] = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  }
  return goals;
}

function goalErrors(form: GoalsForm): Partial<Record<GoalField, string>> {
  const result = validateDietGoals({ id: 'current', updatedAtUtc: '', ...readGoals(form) });
  if (result.ok) return {};
  const errors: Partial<Record<GoalField, string>> = {};
  for (const message of result.errors) {
    const field = GOAL_FIELDS.find((g) => g.message.test(message))?.field;
    if (field) errors[field] ??= message;
  }
  return errors;
}

// ---------- Horários das refeições (H22) ----------

interface ScheduleRow {
  schedule: MealSchedule;
  plan: RecurrencePlan;
  today: EffectiveMeal | undefined;
  /** Fuso do perfil, para mostrar "Adiada para HH:mm". */
  timeZoneId: string;
}

function scheduleTime(plan: RecurrencePlan): string {
  const { rule } = plan;
  return rule.type === 'daily' || rule.type === 'weekly_days' ? rule.times.join(', ') : '';
}

function scheduleDays(plan: RecurrencePlan): string {
  const { rule } = plan;
  if (rule.type !== 'weekly_days') return 'todos os dias';
  return WEEKDAYS.filter((w) => rule.days.includes(w.day))
    .map((w) => w.label)
    .join(', ');
}

/** Estado de hoje: "Pendente", "Comida", "Adiada para 13:00" (no fuso do perfil)… */
function scheduleState(meal: EffectiveMeal | undefined, timeZoneId: string): string {
  if (!meal) return 'Hoje não';
  switch (meal.state) {
    case 'pending':
      return 'Pendente';
    case 'eaten':
      return 'Comida';
    case 'merged':
      return 'Juntada com a próxima';
    case 'postponed':
      if (meal.afterWorkout || meal.dueAtUtc === undefined) return 'Adiada para depois do treino';
      return `Adiada para ${formatInTimeZone(new Date(meal.dueAtUtc), timeZoneId, 'HH:mm')}`;
  }
}

async function loadSchedules(data: DataLayer): Promise<ScheduleRow[]> {
  // O mesmo fuso que o repositório usa para o plano das refeições: o do perfil.
  const timeZoneId = (await data.profile.get())?.timeZoneId ?? deviceTimeZone();
  const date = utcToLocalDate(new Date().toISOString(), timeZoneId);
  const [list, day] = await Promise.all([data.mealSchedule.list(), data.mealSchedule.day(date)]);
  return list
    .map(({ schedule, plan }) => ({ schedule, plan, timeZoneId, today: day.find((m) => m.schedule.id === schedule.id) }))
    .sort((a, b) => scheduleTime(a.plan).localeCompare(scheduleTime(b.plan)));
}

/** Seção "Horários das refeições": lista do dia com o estado, novo, editar e arquivar. */
function MealSchedulesSection({ data }: ScreenProps) {
  const [rows, setRows] = useState<ScheduleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  /** `null` = formulário fechado; `''` = novo; id = editar. */
  const [editing, setEditing] = useState<string | null>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);

  const reload = useCallback(async () => {
    try {
      setRows(await loadSchedules(data));
    } catch {
      setError('Não foi possível carregar os horários das refeições.');
    }
  }, [data]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function closeForm(message: string): void {
    setEditing(null);
    setStatus(message);
    requestAnimationFrame(() => newButtonRef.current?.focus());
  }

  async function archive(row: ScheduleRow): Promise<void> {
    setError(null);
    try {
      await data.mealSchedule.archive(row.schedule.id, new Date().toISOString());
      setStatus(`${row.schedule.label} arquivado.`);
      await reload();
    } catch {
      setError(`Não foi possível arquivar ${row.schedule.label}. Tente de novo.`);
    }
  }

  return (
    <section aria-labelledby="alimentacao-horarios" class="nutrition__block">
      <h2 id="alimentacao-horarios" class="section-title">
        Horários das refeições
      </h2>
      <p class="field__hint">
        Os avisos de horário vêm pelo Calendário (.ics), com até 3 lembretes silenciosos por refeição.
      </p>
      <p class="muted" aria-live="polite">
        {status}
      </p>
      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}
      {rows === null && !error && <p class="muted">Carregando…</p>}
      {rows !== null && rows.length === 0 && <p class="muted">Nenhum horário cadastrado.</p>}
      {rows !== null && rows.length > 0 && (
        <ul class="nutrition__schedules" aria-label="Horários cadastrados">
          {rows.map((row) => {
            const { schedule } = row;
            return (
              <li key={schedule.id} class="nutrition__schedule">
                <span>
                  <strong>{`${schedule.label} · ${scheduleTime(row.plan)}`}</strong>
                  {` · ${scheduleDays(row.plan)} · Hoje: ${scheduleState(row.today, row.timeZoneId)}`}
                </span>
                <span class="form__actions">
                  <button type="button" class="btn" onClick={() => setEditing(schedule.id)}>
                    Editar<span class="visually-hidden">{` ${schedule.label}`}</span>
                  </button>
                  <button type="button" class="btn" onClick={() => void archive(row)}>
                    Arquivar<span class="visually-hidden">{` ${schedule.label}`}</span>
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {editing === null ? (
        <button ref={newButtonRef} type="button" class="btn" onClick={() => setEditing('')}>
          Novo horário
        </button>
      ) : (
        <MealScheduleForm
          key={editing}
          data={data}
          {...(editing === '' ? {} : { scheduleId: editing })}
          onSaved={() => {
            closeForm('Horário salvo.');
            void reload();
          }}
          onCancel={() => closeForm('')}
        />
      )}
    </section>
  );
}

// ---------- Tela ----------

/** Item ainda não gravado: alimento próprio (quantidade na unidade dele) ou do catálogo TACO (porção). */
type PendingItem =
  | { key: string; source: 'own'; food: Food; quantityMilli: number }
  | { key: string; source: 'catalog'; food: CatalogFood; portion: Portion };

function pendingName(item: PendingItem): string {
  return item.food.name;
}

function pendingQuantity(item: PendingItem): string {
  if (item.source === 'own') return formatQuantity(item.quantityMilli, item.food.baseUnit);
  const grams = `${formatMilli(portionToGramsMilli(item.food, item.portion))} g`;
  const { portion } = item;
  if (portion.kind === 'measure') {
    const label = item.food.measures.find((m) => m.id === portion.measureId)?.label ?? portion.measureId;
    return `${formatMilli(portion.countMilli)} ${label} (≈ ${grams})`;
  }
  return portion.kind === 'ml' ? `${formatMilli(portion.mlMilli)} ml (≈ ${grams})` : grams;
}

/**
 * Alimentação (H10, H16): busca no catálogo TACO com a porção em unidade coerente,
 * catálogo próprio (opção secundária), refeições, modelos, totais do dia/semana e metas manuais.
 */
export function NutritionScreen({ data }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Registrar refeição
  const [mealType, setMealType] = useState<MealType>('breakfast');
  const [mealName, setMealName] = useState('');
  const [foodId, setFoodId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [mealErrors, setMealErrors] = useState<{ name?: string; quantity?: string; items?: string }>({});
  // Catálogo TACO: alimento em escolha de porção, pesos ajustados nesta visita e
  // a chave que remonta a busca (recentes atualizados) depois de registrar.
  const [picking, setPicking] = useState<CatalogFood | null>(null);
  const [savedGrams, setSavedGrams] = useState<Record<string, Record<string, number>>>({});
  const [searchKey, setSearchKey] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);

  // Editar itens do dia
  const [itemQuantities, setItemQuantities] = useState<Record<string, string>>({});
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});

  // Salvar como modelo
  const [templateFor, setTemplateFor] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [templateError, setTemplateError] = useState<string | null>(null);

  // Metas
  const [goalsForm, setGoalsForm] = useState<GoalsForm>(EMPTY_GOALS);
  const [goalsErrors, setGoalsErrors] = useState<Partial<Record<GoalField, string>>>({});

  const apply = useCallback((next: Loaded) => {
    setLoaded(next);
    setItemQuantities(
      Object.fromEntries(next.meals.flatMap(({ items }) => items.map((item) => [item.id, formatMilli(item.consumedQuantityMilli)]))),
    );
  }, []);

  const reload = useCallback(async () => {
    apply(await loadNutrition(data));
  }, [data, apply]);

  useEffect(() => {
    let active = true;
    loadNutrition(data)
      .then((next) => {
        if (!active) return;
        apply(next);
        setGoalsForm(goalsToForm(next.goals));
      })
      .catch(() => {
        if (active) setLoadError('Não foi possível carregar a alimentação. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data, apply]);

  if (!loaded) {
    return (
      <section aria-labelledby="alimentacao-titulo">
        <h1 id="alimentacao-titulo">Alimentação</h1>
        {loadError ? <p role="alert">{loadError}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  /** Executa uma gravação, recarrega e mostra o status; falha vira um aviso. */
  async function run(action: () => Promise<void>, done: string, failure: string): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      await reload();
      setStatus(done);
      return true;
    } catch {
      setActionError(failure);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ----- Alimento -----
  async function saveFood(food: NewFood): Promise<void> {
    await data.nutrition.saveFood(food, new Date().toISOString());
    await reload();
    setStatus(`${food.name} cadastrado.`);
  }

  // ----- Refeição -----
  const selectedFood = loaded.foods.find((food) => food.id === foodId) ?? loaded.foods[0];

  function addPending(): void {
    if (!selectedFood) {
      setMealErrors((e) => ({ ...e, quantity: 'Cadastre um alimento antes de acrescentar itens.' }));
      return;
    }
    const milli = parseDecimalMilli(quantity);
    if (!(Number.isInteger(milli) && milli > 0 && milli <= 10_000_000)) {
      setMealErrors((e) => ({
        ...e,
        quantity: 'A quantidade deve ser um número maior que zero e de no máximo 10.000 (g, ml ou unidades).',
      }));
      return;
    }
    setPending((items) => [...items, { key: crypto.randomUUID(), source: 'own', food: selectedFood, quantityMilli: milli }]);
    setQuantity('');
    setMealErrors((e) => {
      const { quantity: _q, items: _i, ...rest } = e;
      return rest;
    });
  }

  async function saveMeal(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const errors: { name?: string; items?: string } = {};
    if (mealType === 'other') {
      const [message] = validateName(mealName, 'O nome da refeição');
      if (message) errors.name = message;
    }
    if (pending.length === 0) errors.items = 'Acrescente pelo menos um item à refeição.';
    setMealErrors(errors);
    if (errors.name || errors.items) return;

    const items = pending;
    const ok = await run(
      async () => {
        const input: Parameters<DataLayer['nutrition']['createMeal']>[0] = {
          mealType,
          occurredAtUtc: new Date().toISOString(),
          timeZoneId: deviceTimeZone(),
        };
        if (mealType === 'other') input.customName = mealName.trim();
        const meal = await data.nutrition.createMeal(input, new Date().toISOString());
        try {
          for (const item of items) {
            if (item.source === 'own') await data.nutrition.addItem(meal.id, item.food.id, item.quantityMilli);
            else await data.foodCatalog.addCatalogItem(meal.id, item.food, item.portion, new Date().toISOString());
          }
        } catch (error) {
          // Sem transação única para refeição + itens: desfaz para não deixar refeição pela metade.
          await data.nutrition.deleteMeal(meal.id);
          throw error;
        }
      },
      'Refeição registrada.',
      'Não foi possível registrar a refeição. Tente de novo.',
    );
    if (ok) {
      setPending([]);
      setMealName('');
      setSearchKey((k) => k + 1);
    }
  }

  // ----- Catálogo TACO -----
  function focusSearch(): void {
    // Depois de fechar a porção, o foco volta para a busca (que estava escondida).
    requestAnimationFrame(() => searchRef.current?.querySelector<HTMLInputElement>('input')?.focus());
  }

  function addCatalogPortion(food: CatalogFood, portion: Portion): void {
    setPending((items) => [...items, { key: crypto.randomUUID(), source: 'catalog', food, portion }]);
    setMealErrors(({ items: _i, ...rest }) => rest);
    setStatus(`${food.name} acrescentado à refeição.`);
    setPicking(null);
    focusSearch();
  }

  function cancelPortion(): void {
    setPicking(null);
    focusSearch();
  }

  function saveMeasureGrams(food: CatalogFood, measureId: string, grams: number): void {
    setSavedGrams((all) => ({ ...all, [food.ref]: { ...all[food.ref], [measureId]: grams } }));
    setActionError(null);
    data.foodCatalog.saveMeasureGrams(food.ref, measureId, grams).catch(() => {
      setActionError('Não foi possível salvar o peso da medida. Ele vale só para esta refeição.');
    });
  }

  function openOwnFoodForm(): void {
    const name = document.getElementById('alimento-nome');
    name?.scrollIntoView?.({ block: 'center' });
    name?.focus();
  }

  // ----- Itens do dia -----
  async function saveItemQuantity(itemId: string): Promise<void> {
    const milli = parseDecimalMilli(itemQuantities[itemId] ?? '');
    if (!(Number.isInteger(milli) && milli > 0 && milli <= 10_000_000)) {
      setItemErrors((e) => ({
        ...e,
        [itemId]: 'A quantidade deve ser um número maior que zero e de no máximo 10.000 (g, ml ou unidades).',
      }));
      return;
    }
    setItemErrors(({ [itemId]: _removed, ...rest }) => rest);
    await run(
      () => data.nutrition.updateItemQuantity(itemId, milli).then(() => undefined),
      'Quantidade salva.',
      'Não foi possível salvar a quantidade. Tente de novo.',
    );
  }

  async function removeItem(itemId: string, name: string): Promise<void> {
    await run(() => data.nutrition.removeItem(itemId), `${name} removido da refeição.`, 'Não foi possível remover o item.');
  }

  // ----- Modelos -----
  function openTemplate(mealId: string): void {
    setTemplateFor(mealId);
    setTemplateName('');
    setTemplateError(null);
  }

  async function saveTemplate(e: Event): Promise<void> {
    e.preventDefault();
    if (!templateFor || busy) return;
    const [message] = validateName(templateName, 'O nome do modelo');
    if (message) {
      setTemplateError(message);
      return;
    }
    setTemplateError(null);
    const mealId = templateFor;
    const name = templateName.trim();
    const ok = await run(
      () => data.nutrition.saveMealAsTemplate(mealId, name, new Date().toISOString()).then(() => undefined),
      `Modelo "${name}" salvo.`,
      'Não foi possível salvar o modelo. Tente de novo.',
    );
    if (ok) setTemplateFor(null);
  }

  async function logTemplate(template: MealTemplate): Promise<void> {
    if (busy) return;
    await run(
      () => data.nutrition.logTemplate(template.id, new Date().toISOString(), deviceTimeZone()).then(() => undefined),
      `${template.name} registrado.`,
      'Não foi possível registrar o modelo. Tente de novo.',
    );
  }

  // ----- Metas -----
  async function saveGoals(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const errors = goalErrors(goalsForm);
    setGoalsErrors(errors);
    if (Object.keys(errors).length > 0) return;
    let saved: DietGoals | undefined;
    const ok = await run(
      async () => {
        await data.nutrition.saveGoals(readGoals(goalsForm), new Date().toISOString());
        saved = await data.nutrition.getGoals();
      },
      'Metas salvas.',
      'Não foi possível salvar as metas. Tente de novo.',
    );
    if (ok) setGoalsForm(goalsToForm(saved));
  }

  // ----- Dia completo -----
  async function toggleDayComplete(): Promise<void> {
    if (busy) return;
    const next = !dayComplete;
    await run(
      () => data.nutrition.markDayComplete(date, next, new Date().toISOString()),
      next ? 'Dia marcado como completo.' : 'Marcação de dia completo retirada.',
      'Não foi possível salvar a marcação. Tente de novo.',
    );
  }

  const { date, foods, meals, dayTotals, weekTotals, templates, goals, week, dayComplete } = loaded;

  function totalsList(n: Nutrients, withGoals: boolean) {
    const goal = (value: number | undefined, unit: string) => (withGoals && value !== undefined ? ` de ${value} ${unit}` : '');
    return (
      <dl class="nutrition__totals">
        <div>
          <dt>Energia</dt>
          <dd>
            {' '}
            {formatKcal(n.energyMilliKcal)}
            {goal(goals?.dailyEnergyKcal, 'kcal')}
          </dd>
        </div>
        <div>
          <dt>Proteína</dt>
          <dd>
            {' '}
            {formatGrams(n.proteinMg)}
            {goal(goals?.dailyProteinG, 'g')}
          </dd>
        </div>
        <div>
          <dt>Carboidrato</dt>
          <dd>
            {' '}
            {formatGrams(n.carbsMg)}
            {goal(goals?.dailyCarbsG, 'g')}
          </dd>
        </div>
        <div>
          <dt>Gordura</dt>
          <dd>
            {' '}
            {formatGrams(n.fatMg)}
            {goal(goals?.dailyFatG, 'g')}
          </dd>
        </div>
      </dl>
    );
  }

  return (
    <section aria-labelledby="alimentacao-titulo" class="nutrition">
      <h1 id="alimentacao-titulo">Alimentação</h1>

      <p role="status" class="muted">
        {status}
      </p>
      {actionError && (
        <p role="alert" class="notice">
          {actionError}
        </p>
      )}

      <section aria-labelledby="alimentacao-hoje" class="nutrition__block">
        <h2 id="alimentacao-hoje" class="section-title">
          Ingestão informada de hoje
        </h2>
        {totalsList(dayTotals, true)}
        <button
          type="button"
          class={`btn nutrition__complete${dayComplete ? ' btn--primary' : ''}`}
          aria-pressed={dayComplete ? 'true' : 'false'}
          aria-describedby="alimentacao-completo-dica"
          disabled={busy}
          onClick={toggleDayComplete}
        >
          Dia completo
        </button>
        <p id="alimentacao-completo-dica" class="field__hint">
          Marque quando tiver registrado tudo o que comeu hoje. Só os dias marcados entram na estimativa do Balanço.
        </p>
      </section>

      <section aria-labelledby="alimentacao-semana" class="nutrition__block">
        <h2 id="alimentacao-semana" class="section-title">
          Ingestão informada da semana
        </h2>
        <p class="muted">{`De ${shortDate(week.from)} a ${shortDate(week.to)}`}</p>
        {totalsList(weekTotals, false)}
      </section>

      <section aria-labelledby="alimentacao-refeicoes" class="nutrition__block">
        <h2 id="alimentacao-refeicoes" class="section-title">
          Refeições de hoje
        </h2>
        {meals.length === 0 && <p class="muted">Nenhuma refeição registrada hoje.</p>}
        {meals.map(({ meal, items }) => (
          <article key={meal.id} class="card nutrition__meal" aria-labelledby={`refeicao-${meal.id}`}>
            <h3 id={`refeicao-${meal.id}`} class="nutrition__meal-title">
              {mealTitle(meal)}
            </h3>
            {items.length === 0 && <p class="muted">Sem itens.</p>}
            <ul class="nutrition__items">
              {items.map((item) => {
                const inputId = `item-${item.id}`;
                const errorId = `item-${item.id}-erro`;
                const error = itemErrors[item.id];
                return (
                  <li key={item.id} class="nutrition__item">
                    <p class="nutrition__item-summary">
                      <strong>{item.foodNameSnapshot}</strong>
                      {` · ${formatQuantity(item.consumedQuantityMilli, item.baseUnitSnapshot)} · ${formatKcal(item.totals.energyMilliKcal)}`}
                    </p>
                    <div class="nutrition__item-edit">
                      <div class="field">
                        <label for={inputId}>{`Quantidade de ${item.foodNameSnapshot}`}</label>
                        <input
                          id={inputId}
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          value={itemQuantities[item.id] ?? ''}
                          onInput={(e) => {
                            const value = (e.currentTarget as HTMLInputElement).value;
                            setItemQuantities((q) => ({ ...q, [item.id]: value }));
                          }}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                        />
                        {error && (
                          <p id={errorId} role="alert" class="field__error">
                            {error}
                          </p>
                        )}
                      </div>
                      <button type="button" class="btn" disabled={busy} onClick={() => saveItemQuantity(item.id)}>
                        Salvar<span class="visually-hidden">{` quantidade de ${item.foodNameSnapshot}`}</span>
                      </button>
                      <button type="button" class="btn" disabled={busy} onClick={() => removeItem(item.id, item.foodNameSnapshot)}>
                        Remover<span class="visually-hidden">{` ${item.foodNameSnapshot}`}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {items.length > 0 && templateFor !== meal.id && (
              <button type="button" class="btn" onClick={() => openTemplate(meal.id)}>
                Salvar como modelo<span class="visually-hidden">{` (${mealTitle(meal)})`}</span>
              </button>
            )}
            {templateFor === meal.id && (
              <form class="nutrition__template-form" onSubmit={saveTemplate} noValidate>
                <div class="field">
                  <label for={`modelo-${meal.id}`}>Nome do modelo</label>
                  <input
                    id={`modelo-${meal.id}`}
                    type="text"
                    autoComplete="off"
                    maxLength={120}
                    value={templateName}
                    onInput={(e) => setTemplateName((e.currentTarget as HTMLInputElement).value)}
                    aria-invalid={templateError ? true : undefined}
                    aria-describedby={templateError ? `modelo-${meal.id}-erro` : undefined}
                  />
                  {templateError && (
                    <p id={`modelo-${meal.id}-erro`} role="alert" class="field__error">
                      {templateError}
                    </p>
                  )}
                </div>
                <div class="form__actions">
                  <button type="submit" class="btn btn--primary" disabled={busy}>
                    Salvar modelo
                  </button>
                  <button type="button" class="btn" onClick={() => setTemplateFor(null)}>
                    Cancelar
                  </button>
                </div>
              </form>
            )}
          </article>
        ))}
      </section>

      <section aria-labelledby="alimentacao-modelos" class="nutrition__block">
        <h2 id="alimentacao-modelos" class="section-title">
          Modelos de refeição
        </h2>
        {templates.length === 0 ? (
          <p class="muted">Salve uma refeição do dia como modelo para registrá-la de novo com um toque.</p>
        ) : (
          <div class="nutrition__templates">
            {templates.map((template) => (
              <button key={template.id} type="button" class="btn" disabled={busy} onClick={() => logTemplate(template)}>
                {`Registrar ${template.name}`}
              </button>
            ))}
          </div>
        )}
      </section>

      <MealSchedulesSection data={data} />

      <section aria-labelledby="alimentacao-registrar" class="nutrition__block">
        <h2 id="alimentacao-registrar" class="section-title">
          Registrar refeição
        </h2>
        <form class="form" onSubmit={saveMeal} noValidate>
          <div class="field">
            <label for="refeicao-tipo">Tipo de refeição</label>
            <select id="refeicao-tipo" value={mealType} onChange={(e) => setMealType((e.currentTarget as HTMLSelectElement).value as MealType)}>
              {MEAL_TYPES.map((type) => (
                <option key={type} value={type}>
                  {MEAL_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
          {mealType === 'other' && (
            <div class="field">
              <label for="refeicao-nome">Nome da refeição</label>
              <input
                id="refeicao-nome"
                type="text"
                autoComplete="off"
                maxLength={120}
                value={mealName}
                onInput={(e) => setMealName((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={mealErrors.name ? true : undefined}
                aria-describedby={mealErrors.name ? 'refeicao-nome-erro' : undefined}
              />
              {mealErrors.name && (
                <p id="refeicao-nome-erro" role="alert" class="field__error">
                  {mealErrors.name}
                </p>
              )}
            </div>
          )}

          <div ref={searchRef} hidden={picking !== null}>
            <FoodSearch key={searchKey} data={data} onPick={setPicking} onNotFound={openOwnFoodForm} />
          </div>
          {picking && (
            <PortionPicker
              key={picking.ref}
              food={picking}
              {...(savedGrams[picking.ref] ? { gramsOverride: savedGrams[picking.ref] } : {})}
              onConfirm={(portion) => addCatalogPortion(picking, portion)}
              onSaveMeasureGrams={(measureId, grams) => saveMeasureGrams(picking, measureId, grams)}
              onCancel={cancelPortion}
            />
          )}

          <h3 class="nutrition__subtitle">Seus alimentos</h3>
          {foods.length === 0 ? (
            <p class="muted">Os alimentos que você cadastrar em “Cadastrar alimento” aparecem aqui.</p>
          ) : (
            <div class="form__row">
              <div class="field">
                <label for="refeicao-alimento">Alimento</label>
                <select
                  id="refeicao-alimento"
                  value={selectedFood?.id ?? ''}
                  onChange={(e) => setFoodId((e.currentTarget as HTMLSelectElement).value)}
                >
                  {foods.map((food) => (
                    <option key={food.id} value={food.id}>
                      {food.name}
                    </option>
                  ))}
                </select>
              </div>
              <div class="field">
                <label for="refeicao-quantidade">Quantidade</label>
                <input
                  id="refeicao-quantidade"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={quantity}
                  onInput={(e) => setQuantity((e.currentTarget as HTMLInputElement).value)}
                  aria-invalid={mealErrors.quantity ? true : undefined}
                  aria-describedby={['refeicao-quantidade-dica', mealErrors.quantity ? 'refeicao-quantidade-erro' : '']
                    .filter(Boolean)
                    .join(' ')}
                />
                {selectedFood && (
                  <p id="refeicao-quantidade-dica" class="field__hint">
                    {`Em ${selectedFood.baseUnit === 'unit' ? 'unidades' : selectedFood.baseUnit}`}
                  </p>
                )}
                {mealErrors.quantity && (
                  <p id="refeicao-quantidade-erro" role="alert" class="field__error">
                    {mealErrors.quantity}
                  </p>
                )}
              </div>
            </div>
          )}
          <div class="form__actions">
            <button type="button" class="btn" disabled={foods.length === 0} onClick={addPending}>
              Adicionar item
            </button>
          </div>

          {pending.length > 0 && (
            <ul class="nutrition__pending" aria-label="Itens da refeição">
              {pending.map((item) => (
                <li key={item.key}>
                  <span>{`${pendingName(item)} · ${pendingQuantity(item)}`}</span>
                  <button type="button" class="btn" onClick={() => setPending((list) => list.filter((p) => p.key !== item.key))}>
                    Tirar<span class="visually-hidden">{` ${pendingName(item)} da lista`}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {mealErrors.items && (
            <p role="alert" class="field__error">
              {mealErrors.items}
            </p>
          )}

          <div class="form__actions">
            <button type="submit" class="btn btn--primary" disabled={busy}>
              Registrar refeição
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="alimentacao-cadastrar" class="nutrition__block">
        <h2 id="alimentacao-cadastrar" class="section-title">
          Cadastrar alimento
        </h2>
        <FoodForm onSave={saveFood} />
      </section>

      <section aria-labelledby="alimentacao-metas" class="nutrition__block">
        <h2 id="alimentacao-metas" class="section-title">
          Metas
        </h2>
        <p class="field__hint">
          Opcionais. Preencha só se você já tem metas definidas, de preferência com um profissional de saúde. Deixe em
          branco para não usar.
        </p>
        <form class="form" onSubmit={saveGoals} noValidate>
          <div class="nutrition__grid">
            {GOAL_FIELDS.map(({ field, label, id }) => (
              <div class="field" key={field}>
                <label for={id}>{label}</label>
                <input
                  id={id}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={goalsForm[field]}
                  onInput={(e) => {
                    const value = (e.currentTarget as HTMLInputElement).value;
                    setGoalsForm((f) => ({ ...f, [field]: value }));
                  }}
                  aria-invalid={goalsErrors[field] ? true : undefined}
                  aria-describedby={goalsErrors[field] ? `${id}-erro` : undefined}
                />
                {goalsErrors[field] && (
                  <p id={`${id}-erro`} role="alert" class="field__error">
                    {goalsErrors[field]}
                  </p>
                )}
              </div>
            ))}
          </div>
          <div class="form__actions">
            <button type="submit" class="btn btn--primary" disabled={busy}>
              Salvar metas
            </button>
          </div>
        </form>
      </section>
    </section>
  );
}
