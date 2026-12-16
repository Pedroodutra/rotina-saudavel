import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import {
  describeOccurrenceResponse,
  validateMedicationPlan,
  type MedicationLogStatus,
  type MedicationPlan,
  type MedicationPlanChanges,
  type OccurrenceResponse,
} from '../../domain/medication';
import { expandPlan, validateRule } from '../../domain/recurrence';
import { deviceTimeZone, localToUtc, utcToLocalDate } from '../../domain/time';
import type { LocalDate, Occurrence, RecurrencePlan, RecurrenceRule, Weekday } from '../../domain/types';
import { parseTimeList, TimeListInput } from '../components/time-list-input';
import type { ScreenProps } from '../tabs';
import './health.css';

/** Fim aberto para buscar registros por `recordedAtUtc` (a dose pode ser marcada a qualquer hora). */
const FAR_FUTURE_UTC = '9999-12-31T23:59:59.999Z';

type RuleType = RecurrenceRule['type'];

const RULE_LABEL: Record<Exclude<RuleType, 'daily_window'>, string> = {
  daily: 'Todo dia',
  weekly_days: 'Em dias da semana',
  interval_days: 'A cada N dias',
  once: 'Uma vez',
};

const WEEKDAYS: ReadonlyArray<{ day: Weekday; label: string }> = [
  { day: 1, label: 'Segunda' },
  { day: 2, label: 'Terça' },
  { day: 3, label: 'Quarta' },
  { day: 4, label: 'Quinta' },
  { day: 5, label: 'Sexta' },
  { day: 6, label: 'Sábado' },
  { day: 0, label: 'Domingo' },
];

const ANSWER_LABEL: Record<MedicationLogStatus, string> = {
  taken: 'Registrado: tomei',
  taken_late: 'Registrado: tomei com atraso',
  not_taken: 'Registrado: não tomei',
};

/** Campos do formulário como a pessoa digita. */
interface FormValues {
  name: string;
  instructions: string;
  ruleType: Exclude<RuleType, 'daily_window'>;
  days: Weekday[];
  everyDays: string;
  date: string;
  times: string;
  startsOn: string;
  endsOn: string;
}

const EMPTY_FORM: FormValues = {
  name: '',
  instructions: '',
  ruleType: 'daily',
  days: [],
  everyDays: '2',
  date: '',
  times: '',
  startsOn: '',
  endsOn: '',
};

/** Dados prontos para o repositório. */
interface MedicationInput {
  name: string;
  instructions: string;
  startsOn?: LocalDate;
  endsOn?: LocalDate;
  rule: RecurrenceRule;
}

function buildRule(values: FormValues): RecurrenceRule {
  const times = parseTimeList(values.times);
  switch (values.ruleType) {
    case 'weekly_days':
      return { type: 'weekly_days', days: [...values.days].sort((a, b) => a - b), times };
    case 'interval_days':
      return { type: 'interval_days', everyDays: Number(values.everyDays), times };
    case 'once':
      return { type: 'once', date: values.date, time: times[0] ?? '' };
    default:
      return { type: 'daily', times };
  }
}

/** Valida com as regras do domínio e devolve a entrada pronta, ou os erros. */
function readForm(values: FormValues): { ok: true; input: MedicationInput } | { ok: false; errors: string[] } {
  const input: MedicationInput = { name: values.name.trim(), instructions: values.instructions.trim(), rule: buildRule(values) };
  if (values.ruleType !== 'once') {
    if (values.startsOn !== '') input.startsOn = values.startsOn;
    if (values.endsOn !== '') input.endsOn = values.endsOn;
  }
  const errors: string[] = [];
  const plan = validateMedicationPlan({ ...input, id: '', revision: 1, recurrencePlanId: '' });
  if (!plan.ok) errors.push(...plan.errors);
  const rule = validateRule(input.rule);
  if (!rule.ok) errors.push(...rule.errors);
  if (values.ruleType === 'once' && parseTimeList(values.times).length > 1) {
    errors.push('Para uma dose única, informe só um horário.');
  }
  return errors.length === 0 ? { ok: true, input } : { ok: false, errors };
}

function valuesFrom(plan: MedicationPlan, recurrence: RecurrencePlan): FormValues {
  const values: FormValues = {
    ...EMPTY_FORM,
    name: plan.name,
    instructions: plan.instructions,
    startsOn: plan.startsOn ?? '',
    endsOn: plan.endsOn ?? '',
  };
  const { rule } = recurrence;
  switch (rule.type) {
    case 'daily':
      return { ...values, ruleType: 'daily', times: rule.times.join(', ') };
    case 'weekly_days':
      return { ...values, ruleType: 'weekly_days', days: [...rule.days], times: rule.times.join(', ') };
    case 'interval_days':
      return { ...values, ruleType: 'interval_days', everyDays: String(rule.everyDays), times: rule.times.join(', ') };
    case 'once':
      return { ...values, ruleType: 'once', date: rule.date, times: rule.time };
    default:
      return values;
  }
}

function describeRule(rule: RecurrenceRule): string {
  switch (rule.type) {
    case 'daily':
      return `Todo dia às ${rule.times.join(', ')}`;
    case 'weekly_days': {
      const days = WEEKDAYS.filter(({ day }) => rule.days.includes(day)).map(({ label }) => label.toLowerCase());
      return `${days.join(', ')} às ${rule.times.join(', ')}`;
    }
    case 'interval_days':
      return `A cada ${rule.everyDays} ${rule.everyDays === 1 ? 'dia' : 'dias'} às ${rule.times.join(', ')}`;
    case 'once':
      return `Em ${rule.date.split('-').reverse().join('/')} às ${rule.time}`;
    default:
      return '';
  }
}

interface MedicationFormProps {
  idPrefix: string;
  title: string;
  initial: FormValues;
  onSubmit: (input: MedicationInput) => Promise<void>;
  onCancel?: () => void;
}

/** Formulário de cadastro e de edição (mesmos campos). */
function MedicationForm({ idPrefix, title, initial, onSubmit, onCancel }: MedicationFormProps) {
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const id = (field: string) => `${idPrefix}-${field}`;

  function set<K extends keyof FormValues>(field: K, value: FormValues[K]): void {
    setValues((current) => ({ ...current, [field]: value }));
  }

  function text(field: 'name' | 'instructions' | 'everyDays' | 'date' | 'startsOn' | 'endsOn') {
    return (e: Event) => set(field, (e.currentTarget as HTMLInputElement).value);
  }

  function toggleDay(day: Weekday, checked: boolean): void {
    setValues((current) => ({
      ...current,
      days: checked ? [...current.days.filter((d) => d !== day), day] : current.days.filter((d) => d !== day),
    }));
  }

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const result = readForm(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      await onSubmit(result.input);
    } catch {
      setErrors(['Não foi possível salvar. Confira os campos e tente de novo.']);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="form" aria-label={title} onSubmit={submit} noValidate>
      <div class="field">
        <label for={id('nome')}>Nome</label>
        <input id={id('nome')} type="text" autoComplete="off" value={values.name} onInput={text('name')} />
      </div>
      <div class="field">
        <label for={id('instrucao')}>Instrução (opcional)</label>
        <input
          id={id('instrucao')}
          type="text"
          autoComplete="off"
          value={values.instructions}
          aria-describedby={id('instrucao-dica')}
          onInput={text('instructions')}
        />
        <p id={id('instrucao-dica')} class="field__hint">
          Texto livre, do jeito que você preferir. O app não interpreta nem calcula doses.
        </p>
      </div>
      <div class="field">
        <label for={id('recorrencia')}>Recorrência</label>
        <select
          id={id('recorrencia')}
          value={values.ruleType}
          onChange={(e) => set('ruleType', e.currentTarget.value as FormValues['ruleType'])}
        >
          {Object.entries(RULE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {values.ruleType === 'weekly_days' && (
        <fieldset class="weekdays">
          <legend>Dias da semana</legend>
          <div class="weekdays__options">
            {WEEKDAYS.map(({ day, label }) => (
              <label key={day} class="weekdays__option">
                <input
                  type="checkbox"
                  checked={values.days.includes(day)}
                  onChange={(e) => toggleDay(day, e.currentTarget.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {values.ruleType === 'interval_days' && (
        <div class="field">
          <label for={id('acada')}>A cada quantos dias</label>
          <input id={id('acada')} type="number" inputMode="numeric" min={1} value={values.everyDays} onInput={text('everyDays')} />
        </div>
      )}

      {values.ruleType === 'once' && (
        <div class="field">
          <label for={id('data')}>Data</label>
          <input id={id('data')} type="date" value={values.date} onInput={text('date')} />
        </div>
      )}

      <TimeListInput
        id={id('horarios')}
        label="Horários"
        value={values.times}
        onInput={(value) => set('times', value)}
        hint={values.ruleType === 'once' ? 'Um horário, ex.: 08:00' : 'Separe por vírgula, ex.: 08:00, 20:00'}
      />

      {values.ruleType !== 'once' && (
        <div class="form__row">
          <div class="field">
            <label for={id('inicio')}>Início (opcional)</label>
            <input id={id('inicio')} type="date" value={values.startsOn} onInput={text('startsOn')} />
          </div>
          <div class="field">
            <label for={id('fim')}>Fim (opcional)</label>
            <input id={id('fim')} type="date" value={values.endsOn} onInput={text('endsOn')} />
          </div>
        </div>
      )}

      {errors.length > 0 && (
        <div role="alert" class="notice">
          <ul class="error-list">
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}

      <div class="form__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar
        </button>
        {onCancel && (
          <button type="button" class="btn" onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

interface Dose {
  occurrence: Occurrence;
  plan: MedicationPlan;
  response: OccurrenceResponse;
}

interface Loaded {
  medications: Array<{ plan: MedicationPlan; recurrence: RecurrencePlan }>;
  doses: Dose[];
}

async function loadMedications(data: DataLayer): Promise<Loaded> {
  const timeZoneId = deviceTimeZone();
  const nowUtc = new Date().toISOString();
  const date = utcToLocalDate(nowUtc, timeZoneId);
  const dayStartUtc = localToUtc(date, '00:00', timeZoneId).utc;
  const [medications, logs] = await Promise.all([
    data.medication.listActive(),
    data.medication.logsBetween(dayStartUtc, FAR_FUTURE_UTC),
  ]);
  const logByKey = new Map(logs.map((log) => [log.occurrenceKey, log]));
  const doses = medications
    .filter(({ recurrence }) => recurrence.enabled)
    .flatMap(({ plan, recurrence }) =>
      expandPlan(recurrence, date, date).map((occurrence) => ({
        occurrence,
        plan,
        response: describeOccurrenceResponse(occurrence, logByKey.get(occurrence.occurrenceKey), nowUtc),
      })),
    )
    .sort((a, b) => a.occurrence.scheduledAtUtc.localeCompare(b.occurrence.scheduledAtUtc));
  medications.sort((a, b) => a.plan.name.localeCompare(b.plan.name, 'pt-BR'));
  return { medications, doses };
}

/** Remédios e suplementos (H4): cadastro, lista, edição, arquivo e doses de hoje. Abrir a tela não grava nada. */
export function MedicationsScreen({ data }: ScreenProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newFormKey, setNewFormKey] = useState(0);

  const reload = useCallback(async () => {
    setLoaded(await loadMedications(data));
  }, [data]);

  useEffect(() => {
    let active = true;
    loadMedications(data)
      .then((next) => {
        if (active) setLoaded(next);
      })
      .catch(() => {
        if (active) setError('Não foi possível carregar os remédios. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data]);

  if (!loaded) {
    return (
      <section aria-labelledby="remedios-titulo">
        <h1 id="remedios-titulo">Remédios</h1>
        {error ? <p role="alert">{error}</p> : <p class="muted">Carregando…</p>}
      </section>
    );
  }

  async function act(key: string, action: () => Promise<unknown>, done: string): Promise<void> {
    setBusyKey(key);
    setError(null);
    try {
      await action();
      await reload();
      setStatus(done);
    } catch {
      setError('Não foi possível salvar. Tente de novo.');
    } finally {
      setBusyKey(null);
    }
  }

  async function create(input: MedicationInput): Promise<void> {
    const { rule, ...plan } = input;
    const today = utcToLocalDate(new Date().toISOString(), deviceTimeZone());
    await data.medication.create(plan, rule, today);
    await reload();
    setNewFormKey((k) => k + 1);
    setStatus(`${input.name} cadastrado.`);
  }

  async function edit(planId: string, input: MedicationInput): Promise<void> {
    const { rule, startsOn, endsOn, ...text } = input;
    // Campo de data vazio na edição = remover a data do plano.
    const changes: MedicationPlanChanges = { ...text, startsOn: startsOn ?? null, endsOn: endsOn ?? null };
    const today = utcToLocalDate(new Date().toISOString(), deviceTimeZone());
    await data.medication.update(planId, changes, rule, today);
    await reload();
    setEditingId(null);
    setStatus(`${input.name} atualizado.`);
  }

  function answer(dose: Dose, status: MedicationLogStatus): Promise<void> {
    return act(
      dose.occurrence.occurrenceKey,
      () => data.medication.record(dose.occurrence, status, new Date().toISOString()),
      'Resposta registrada.',
    );
  }

  function renderDose(dose: Dose) {
    const { occurrence, plan, response } = dose;
    const time = occurrence.resolvedLocalTime;
    const busy = busyKey === occurrence.occurrenceKey;
    const label = (action: string) => `${action} ${plan.name} às ${time}`;
    return (
      <li key={occurrence.occurrenceKey} class={response.kind === 'answered' ? 'card card--done' : 'card'}>
        <div class="card__head">
          <span class="card__time">{time}</span>
          <span class="tag">Remédio</span>
        </div>
        <p class="card__title">{plan.name}</p>
        {plan.instructions !== '' && <p class="card__detail">{plan.instructions}</p>}
        {response.kind === 'answered' ? (
          <p class="card__status card__status--done">{ANSWER_LABEL[response.status]}</p>
        ) : (
          <>
            {response.kind === 'no_response' && <p class="card__status">Sem resposta registrada</p>}
            <div class="card__actions">
              <button type="button" class="btn" disabled={busy} aria-label={label('Tomei')} onClick={() => answer(dose, 'taken')}>
                Tomei
              </button>
              {response.kind === 'no_response' && (
                <button
                  type="button"
                  class="btn"
                  disabled={busy}
                  aria-label={label('Tomei com atraso')}
                  onClick={() => answer(dose, 'taken_late')}
                >
                  Tomei com atraso
                </button>
              )}
              <button
                type="button"
                class="btn"
                disabled={busy}
                aria-label={label('Não tomei')}
                onClick={() => answer(dose, 'not_taken')}
              >
                Não tomei
              </button>
            </div>
          </>
        )}
      </li>
    );
  }

  const { medications, doses } = loaded;

  return (
    <section aria-labelledby="remedios-titulo">
      <h1 id="remedios-titulo">Remédios</h1>
      <p class="muted">
        O app só organiza lembretes e guarda o que você informar. Em caso de dúvida sobre uma dose, converse com quem
        prescreveu ou com um farmacêutico.
      </p>

      <p role="status" class="muted">
        {status}
      </p>
      {error && (
        <p role="alert" class="notice">
          {error}
        </p>
      )}

      <h2 class="section-title">Doses de hoje</h2>
      {doses.length === 0 ? (
        <p class="empty">Nenhuma dose planejada para hoje.</p>
      ) : (
        <ul class="timeline" aria-label="Doses de hoje">
          {doses.map(renderDose)}
        </ul>
      )}

      <h2 class="section-title">Meus remédios</h2>
      {medications.length === 0 ? (
        <p class="empty">Nenhum remédio ou suplemento cadastrado ainda.</p>
      ) : (
        <ul class="timeline" aria-label="Meus remédios">
          {medications.map(({ plan, recurrence }) => (
            <li key={plan.id} class="card">
              {editingId === plan.id ? (
                <MedicationForm
                  idPrefix={`editar-${plan.id}`}
                  title={`Editar ${plan.name}`}
                  initial={valuesFrom(plan, recurrence)}
                  onSubmit={(input) => edit(plan.id, input)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <p class="card__title">{plan.name}</p>
                  {plan.instructions !== '' && <p class="card__detail">{plan.instructions}</p>}
                  <p class="card__detail">{describeRule(recurrence.rule)}</p>
                  <div class="card__actions">
                    <button
                      type="button"
                      class="btn"
                      aria-label={`Editar ${plan.name}`}
                      onClick={() => setEditingId(plan.id)}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      class="btn"
                      disabled={busyKey === plan.id}
                      aria-label={`Arquivar ${plan.name}`}
                      onClick={() =>
                        act(plan.id, () => data.medication.archive(plan.id, new Date().toISOString()), `${plan.name} arquivado.`)
                      }
                    >
                      Arquivar
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2 class="section-title">Novo remédio</h2>
      <MedicationForm key={newFormKey} idPrefix={`novo-${newFormKey}`} title="Novo remédio" initial={EMPTY_FORM} onSubmit={create} />
    </section>
  );
}
