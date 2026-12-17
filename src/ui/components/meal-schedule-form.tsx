import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { catalogSnapshot } from '../../data/repositories/food-catalog-repo';
import { MAX_MEAL_REMINDERS, type NewMealSchedule } from '../../data/repositories/meal-schedule-repo';
import { portionToGramsMilli, type CatalogFood, type Portion } from '../../domain/food-catalog';
import { isLocalTime } from '../../domain/local-time';
import { DEFAULT_MEAL_REMINDERS_MINUTES } from '../../domain/meal-schedule';
import { MEAL_TYPES, validateName, type MealTemplate, type MealTemplateItem, type MealType } from '../../domain/nutrition';
import type { RecurrenceRule, Weekday } from '../../domain/types';
import type { ScreenProps } from '../tabs';
import { formatMilli, parseDecimalMilli } from './food-form';
import { FoodSearch } from './food-search';
import { PortionPicker } from './portion-picker';

interface MealScheduleFormProps extends ScreenProps {
  /** Horário existente para editar; ausente = novo. */
  scheduleId?: string;
  onSaved: () => void;
  onCancel: () => void;
}

export const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Café da manhã',
  lunch: 'Almoço',
  snack: 'Lanche',
  dinner: 'Jantar',
  other: 'Outra (nome livre)',
};

/** Segunda a domingo, na ordem da semana brasileira (0 = domingo no domínio). */
export const WEEKDAYS: ReadonlyArray<{ day: Weekday; label: string }> = [
  { day: 1, label: 'Seg' },
  { day: 2, label: 'Ter' },
  { day: 3, label: 'Qua' },
  { day: 4, label: 'Qui' },
  { day: 5, label: 'Sex' },
  { day: 6, label: 'Sáb' },
  { day: 0, label: 'Dom' },
];
const ALL_DAYS: readonly Weekday[] = WEEKDAYS.map((w) => w.day);

/** Mesmo teto da quantidade consumida na Alimentação (10.000 g, ml ou unidades). */
const MAX_QUANTITY_MILLI = 10_000_000;
const UNIT_WORD = { g: 'g', ml: 'ml', unit: 'unidades' } as const;

interface DraftItem {
  key: string;
  item: MealTemplateItem;
  quantity: string;
}

interface Draft {
  mealType: MealType;
  label: string;
  time: string;
  days: Weekday[];
  items: DraftItem[];
  reminders: string[];
}

type Errors = Partial<Record<'label' | 'time' | 'days' | 'items' | 'reminders' | 'save', string>>;

function nameOf(type: MealType): string {
  return type === 'other' ? '' : MEAL_LABELS[type];
}

function draftItem(item: MealTemplateItem): DraftItem {
  return { key: crypto.randomUUID(), item, quantity: formatMilli(item.defaultQuantityMilli) };
}

function emptyDraft(): Draft {
  return {
    mealType: 'breakfast',
    label: nameOf('breakfast'),
    time: '',
    days: [...ALL_DAYS],
    items: [],
    reminders: DEFAULT_MEAL_REMINDERS_MINUTES.map(String),
  };
}

function ruleDays(rule: RecurrenceRule): Weekday[] {
  return rule.type === 'weekly_days' ? [...rule.days] : [...ALL_DAYS];
}

function ruleTime(rule: RecurrenceRule): string {
  return rule.type === 'daily' || rule.type === 'weekly_days' ? (rule.times[0] ?? '') : '';
}

/** Item do catálogo TACO planejado em gramas (a mesma base de 100 g do registro). */
function catalogItem(food: CatalogFood, portion: Portion): MealTemplateItem {
  return { ...catalogSnapshot(food), defaultQuantityMilli: portionToGramsMilli(food, portion) };
}

function parseReminder(value: string): number {
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
}

/** Posições dos lembretes com problema: valor que não é minuto inteiro ≥ 0 ou repetido. */
function invalidReminders(values: readonly string[]): Set<number> {
  const minutes = values.map(parseReminder);
  const valid = (m: number): boolean => Number.isSafeInteger(m) && m >= 0;
  const invalid = new Set<number>();
  minutes.forEach((m, i) => {
    if (!valid(m) || minutes.some((other, j) => j !== i && other === m)) invalid.add(i);
  });
  return invalid;
}

/** Valida o rascunho; devolve os erros ou o horário pronto para gravar. */
function readDraft(draft: Draft): { errors: Errors } | { input: NewMealSchedule } {
  const errors: Errors = {};
  const [nameError] = validateName(draft.label, 'O nome da refeição');
  if (nameError) errors.label = nameError;
  if (!isLocalTime(draft.time)) errors.time = 'Informe o horário no formato HH:MM, por exemplo 12:30.';
  if (draft.days.length === 0) errors.days = 'Escolha pelo menos um dia da semana.';

  const quantities = draft.items.map((d) => parseDecimalMilli(d.quantity));
  if (!quantities.every((q) => Number.isInteger(q) && q > 0 && q <= MAX_QUANTITY_MILLI)) {
    errors.items = 'A quantidade de cada item deve ser um número maior que zero e de no máximo 10.000.';
  }

  const reminders = draft.reminders.map(parseReminder);
  if (!reminders.every((m) => Number.isSafeInteger(m) && m >= 0)) {
    errors.reminders = 'Cada lembrete deve ser um número inteiro de minutos, a partir de 0.';
  } else if (new Set(reminders).size !== reminders.length) {
    errors.reminders = 'Dois lembretes com os mesmos minutos: mude ou remova um deles.';
  }

  if (Object.keys(errors).length > 0) return { errors };
  const times = [draft.time];
  const rule: RecurrenceRule =
    draft.days.length === ALL_DAYS.length
      ? { type: 'daily', times }
      : { type: 'weekly_days', days: [...draft.days].sort((a, b) => a - b), times };
  return {
    input: {
      mealType: draft.mealType,
      label: draft.label.trim(),
      plannedItems: draft.items.map((d, i) => ({ ...d.item, defaultQuantityMilli: quantities[i] ?? 0 })),
      remindersMinutesBefore: reminders,
      rule,
    },
  };
}

/** Sugestão para um lembrete novo: o primeiro dos usuais que ainda não está na lista. */
function nextReminder(current: readonly string[]): string {
  const used = new Set(current.map((r) => r.trim()));
  return ['15', '10', '5', '0', '30'].find((m) => !used.has(m)) ?? '';
}

function ErrorText({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" class="field__error">
      {message}
    </p>
  );
}

/**
 * Refeição com horário (H22): tipo/nome, horário e dias, itens planejados (do
 * catálogo ou de um modelo) e os 3 lembretes do Calendário (padrão 15, 5 e 0 min).
 */
export function MealScheduleForm({ data, scheduleId, onSaved, onCancel }: MealScheduleFormProps) {
  const baseId = useId();
  const [draft, setDraft] = useState<Draft | null>(() => (scheduleId === undefined ? emptyDraft() : null));
  const [templates, setTemplates] = useState<MealTemplate[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [picking, setPicking] = useState<CatalogFood | null>(null);
  const [savedGrams, setSavedGrams] = useState<Record<string, Record<string, number>>>({});
  const [searchKey, setSearchKey] = useState(0);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const remindersRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    let active = true;
    data.nutrition
      .listTemplates()
      .then((list) => {
        if (active) setTemplates(list);
      })
      .catch(() => undefined);
    if (scheduleId !== undefined) {
      data.mealSchedule
        .list()
        .then((list) => {
          if (!active) return;
          const found = list.find((s) => s.schedule.id === scheduleId);
          if (!found) {
            setLoadError('Este horário não existe mais.');
            return;
          }
          const { schedule, plan } = found;
          setDraft({
            mealType: schedule.mealType,
            label: schedule.label,
            time: ruleTime(plan.rule),
            days: ruleDays(plan.rule),
            items: schedule.plannedItems.map(draftItem),
            reminders: schedule.remindersMinutesBefore.map(String),
          });
        })
        .catch(() => {
          if (active) setLoadError('Não foi possível carregar o horário. Tente de novo.');
        });
    }
    return () => {
      active = false;
    };
  }, [data, scheduleId]);

  const titleId = `${baseId}-titulo`;
  const title = <h3 id={titleId}>Horário de refeição</h3>;

  if (!draft) {
    return (
      <div class="form">
        {title}
        {loadError ? <p role="alert">{loadError}</p> : <p class="muted">Carregando…</p>}
        <div class="form__actions">
          <button type="button" class="btn" onClick={onCancel}>
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  const ids = {
    type: `${baseId}-tipo`,
    label: `${baseId}-nome`,
    time: `${baseId}-hora`,
    template: `${baseId}-modelo`,
  };
  const update = (changes: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...changes } : d));

  function changeType(next: MealType): void {
    setDraft((d) => {
      if (!d) return d;
      // O nome acompanha o tipo enquanto a pessoa não escreveu um nome próprio.
      const followsType = d.label.trim() === '' || d.label === nameOf(d.mealType);
      return { ...d, mealType: next, label: followsType ? nameOf(next) : d.label };
    });
  }

  function toggleDay(day: Weekday, checked: boolean): void {
    setDraft((d) => (d ? { ...d, days: checked ? [...d.days.filter((x) => x !== day), day] : d.days.filter((x) => x !== day) } : d));
  }

  function applyTemplate(templateId: string): void {
    const template = templates.find((t) => t.id === templateId);
    if (!template) return;
    update({ items: template.items.map(draftItem) });
    setStatus(`Itens do modelo "${template.name}" na lista.`);
  }

  function addCatalogPortion(food: CatalogFood, portion: Portion): void {
    setDraft((d) => (d ? { ...d, items: [...d.items, draftItem(catalogItem(food, portion))] } : d));
    setStatus(`${food.name} acrescentado aos itens planejados.`);
    setPicking(null);
    setSearchKey((k) => k + 1);
    focusSearch();
  }

  function focusSearch(): void {
    // A busca estava escondida (e é remontada): o foco volta para o campo depois de renderizar.
    requestAnimationFrame(() => searchRef.current?.querySelector<HTMLInputElement>('input')?.focus());
  }

  function cancelPortion(): void {
    setPicking(null);
    focusSearch();
  }

  function saveMeasureGrams(food: CatalogFood, measureId: string, grams: number): void {
    setSavedGrams((all) => ({ ...all, [food.ref]: { ...all[food.ref], [measureId]: grams } }));
    data.foodCatalog.saveMeasureGrams(food.ref, measureId, grams).catch(() => {
      setStatus('Não foi possível salvar o peso da medida. Ele vale só para este horário.');
    });
  }

  function setItemQuantity(key: string, quantity: string): void {
    setDraft((d) => (d ? { ...d, items: d.items.map((i) => (i.key === key ? { ...i, quantity } : i)) } : d));
  }

  function setReminder(index: number, value: string): void {
    setDraft((d) => (d ? { ...d, reminders: d.reminders.map((r, i) => (i === index ? value : r)) } : d));
  }

  function removeReminder(index: number): void {
    setDraft((d) => (d ? { ...d, reminders: d.reminders.filter((_, j) => j !== index) } : d));
    // O botão some: o foco vai para o lembrete anterior ou, sem ele, para "Adicionar lembrete".
    requestAnimationFrame(() => {
      const group = remindersRef.current;
      if (!group) return;
      const target =
        index > 0
          ? group.querySelector<HTMLInputElement>(`#${CSS.escape(`${baseId}-lembrete-${index}`)}`)
          : group.querySelector<HTMLButtonElement>('[data-add-reminder]');
      target?.focus();
    });
  }

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    if (!draft || saving.current) return;
    const read = readDraft(draft);
    if ('errors' in read) {
      setErrors(read.errors);
      return;
    }
    setErrors({});
    saving.current = true;
    setBusy(true);
    try {
      await data.mealSchedule.save(scheduleId === undefined ? read.input : { ...read.input, id: scheduleId }, new Date().toISOString());
      onSaved();
    } catch {
      setErrors({ save: 'Não foi possível salvar o horário. Tente de novo.' });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const { reminders, items } = draft;
  const reminderErrorId = `${baseId}-lembretes-erro`;
  const badReminders = errors.reminders ? invalidReminders(reminders) : new Set<number>();

  return (
    <form class="form meal-schedule-form" aria-labelledby={titleId} onSubmit={submit} noValidate>
      {title}
      <div class="field">
        <label for={ids.type}>Tipo da refeição</label>
        <select id={ids.type} value={draft.mealType} onChange={(e) => changeType((e.currentTarget as HTMLSelectElement).value as MealType)}>
          {MEAL_TYPES.map((type) => (
            <option key={type} value={type}>
              {MEAL_LABELS[type]}
            </option>
          ))}
        </select>
      </div>
      <div class="form__row">
        <div class="field">
          <label for={ids.label}>Nome</label>
          <input
            id={ids.label}
            type="text"
            autoComplete="off"
            maxLength={120}
            value={draft.label}
            onInput={(e) => update({ label: (e.currentTarget as HTMLInputElement).value })}
            aria-invalid={errors.label ? true : undefined}
            aria-describedby={errors.label ? `${ids.label}-erro` : undefined}
          />
          <ErrorText id={`${ids.label}-erro`} message={errors.label} />
        </div>
        <div class="field">
          <label for={ids.time}>Horário</label>
          <input
            id={ids.time}
            type="time"
            value={draft.time}
            onInput={(e) => update({ time: (e.currentTarget as HTMLInputElement).value })}
            aria-invalid={errors.time ? true : undefined}
            aria-describedby={errors.time ? `${ids.time}-erro` : undefined}
          />
          <ErrorText id={`${ids.time}-erro`} message={errors.time} />
        </div>
      </div>

      <fieldset class="meal-schedule-form__days">
        <legend>Dias da semana</legend>
        {WEEKDAYS.map((w) => (
          <label key={w.day} class="meal-schedule-form__day">
            <input
              type="checkbox"
              checked={draft.days.includes(w.day)}
              onChange={(e) => toggleDay(w.day, (e.currentTarget as HTMLInputElement).checked)}
            />
            <span>{w.label}</span>
          </label>
        ))}
        <ErrorText id={`${baseId}-dias-erro`} message={errors.days} />
      </fieldset>

      <fieldset class="meal-schedule-form__items">
        <legend>Itens planejados</legend>
        <p class="field__hint">Opcional. Ao tocar “Já comi”, a refeição é registrada com estes itens.</p>
        {templates.length > 0 && (
          <div class="field">
            <label for={ids.template}>Usar um modelo</label>
            <select id={ids.template} value="" onChange={(e) => applyTemplate((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">Escolha um modelo</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div ref={searchRef} hidden={picking !== null}>
          <FoodSearch
            key={searchKey}
            data={data}
            onPick={setPicking}
            onNotFound={() =>
              setStatus('Cadastre o alimento em “Cadastrar alimento”, registre uma refeição com ele e salve como modelo. Depois escolha o modelo aqui.')
            }
          />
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
        {items.length > 0 && (
          <ul class="nutrition__items" aria-label="Itens planejados">
            {items.map((d) => {
              const id = `${baseId}-item-${d.key}`;
              const name = d.item.foodNameSnapshot;
              return (
                <li key={d.key} class="nutrition__item-edit">
                  <div class="field">
                    <label for={id}>{`Quantidade de ${name}`}</label>
                    <input
                      id={id}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={d.quantity}
                      onInput={(e) => setItemQuantity(d.key, (e.currentTarget as HTMLInputElement).value)}
                      aria-describedby={`${id}-dica`}
                    />
                    <p id={`${id}-dica`} class="field__hint">{`Em ${UNIT_WORD[d.item.baseUnitSnapshot]}`}</p>
                  </div>
                  <button type="button" class="btn" onClick={() => update({ items: items.filter((i) => i.key !== d.key) })}>
                    Tirar<span class="visually-hidden">{` ${name} da lista`}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <ErrorText id={`${baseId}-itens-erro`} message={errors.items} />
      </fieldset>

      <fieldset ref={remindersRef} class="meal-schedule-form__reminders">
        <legend>Lembretes do Calendário</legend>
        <p class="field__hint">
          {`Até ${MAX_MEAL_REMINDERS} avisos silenciosos no evento do Calendário (.ics). 0 = na hora.`}
        </p>
        {reminders.map((value, i) => {
          const n = i + 1;
          const id = `${baseId}-lembrete-${n}`;
          const invalid = badReminders.has(i);
          return (
            <div key={n} class="nutrition__item-edit">
              <div class="field">
                <label for={id}>{`Lembrete ${n} (minutos antes)`}</label>
                <input
                  id={id}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={value}
                  onInput={(e) => setReminder(i, (e.currentTarget as HTMLInputElement).value)}
                  aria-invalid={invalid ? true : undefined}
                  aria-describedby={invalid ? reminderErrorId : undefined}
                />
              </div>
              <button type="button" class="btn" onClick={() => removeReminder(i)}>
                {`Remover lembrete ${n}`}
              </button>
            </div>
          );
        })}
        {reminders.length < MAX_MEAL_REMINDERS && (
          <button
            type="button"
            class="btn"
            data-add-reminder=""
            onClick={() => update({ reminders: [...reminders, nextReminder(reminders)] })}
          >
            Adicionar lembrete
          </button>
        )}
        <ErrorText id={reminderErrorId} message={errors.reminders} />
      </fieldset>

      <p class="muted" aria-live="polite">
        {status}
      </p>
      <ErrorText id={`${baseId}-erro`} message={errors.save} />
      <div class="form__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar horário
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
