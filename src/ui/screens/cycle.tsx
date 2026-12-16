import { useCallback, useEffect, useState } from 'preact/hooks';
import {
  CYCLE_NOTES_MAX_LENGTH,
  CYCLE_SYMPTOMS,
  type CycleEntry,
  type CycleEntryType,
  type CycleSymptom,
  type EnergyLevel,
} from '../../domain/cycle';
import { deviceTimeZone, isLocalDate, utcToLocalDate } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import type { ScreenProps } from '../tabs';
import './health.css';
import './nutrition.css';
import './cycle.css';

const SYMPTOM_LABELS: Record<CycleSymptom, string> = {
  cramps: 'Cólica',
  headache: 'Dor de cabeça',
  bloating: 'Inchaço',
  breast_tenderness: 'Sensibilidade nos seios',
  mood_changes: 'Mudanças de humor',
  fatigue: 'Cansaço',
  acne: 'Acne',
  nausea: 'Náusea',
  back_pain: 'Dor nas costas',
};

const TYPE_LABELS: Record<CycleEntryType, string> = {
  bleeding_start: 'Início do sangramento',
  daily_log: 'Registro do dia',
};

interface Form {
  id?: string;
  bleedingStart: boolean;
  date: string;
  symptoms: CycleSymptom[];
  energy: string;
  notes: string;
}

interface FormErrors {
  date?: string;
  notes?: string;
}

function today(): LocalDate {
  return utcToLocalDate(new Date().toISOString(), deviceTimeZone());
}

function emptyForm(): Form {
  return { bleedingStart: false, date: today(), symptoms: [], energy: '', notes: '' };
}

function formFromEntry(entry: CycleEntry): Form {
  return {
    id: entry.id,
    bleedingStart: entry.entryType === 'bleeding_start',
    date: entry.occurredOn,
    symptoms: [...entry.symptoms],
    energy: entry.energyLevel === undefined ? '' : String(entry.energyLevel),
    notes: entry.notes ?? '',
  };
}

function validate(form: Form): FormErrors {
  const errors: FormErrors = {};
  if (form.date.trim() === '') errors.date = 'Informe a data do registro.';
  else if (!isLocalDate(form.date)) errors.date = 'Data inválida: use uma data real.';
  if (form.notes.length > CYCLE_NOTES_MAX_LENGTH) {
    errors.notes = `Observação longa demais: no máximo ${CYCLE_NOTES_MAX_LENGTH} caracteres (agora ${form.notes.length}).`;
  }
  return errors;
}

/** "AAAA-MM-DD" → "DD/MM/AAAA". */
function formatDate(date: LocalDate): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

/** Ciclo (H12): registro descritivo cifrado; nada de previsão nem recomendação. */
export function CycleScreen({ data }: ScreenProps) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [entries, setEntries] = useState<CycleEntry[] | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [errors, setErrors] = useState<FormErrors>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setEntries(await data.cycle.list());
  }, [data]);

  useEffect(() => {
    let active = true;
    const failed = () => {
      if (active) setLoadError('Não foi possível carregar os registros do ciclo. Tente abrir a aba de novo.');
    };
    data.cycle
      .isEnabled()
      .then(async (on) => {
        if (!active) return;
        if (!on) {
          setEnabled(false);
          return;
        }
        // Desliga o "Carregando…" só com a lista em mãos (ou com o erro dela ao lado do formulário).
        try {
          const list = await data.cycle.list();
          if (active) setEntries(list);
        } catch {
          failed();
        }
        if (active) setEnabled(true);
      })
      .catch(failed);
    return () => {
      active = false;
    };
  }, [data]);

  if (enabled === false) {
    return (
      <section aria-labelledby="ciclo-titulo">
        <h1 id="ciclo-titulo">Ciclo</h1>
        <p class="notice">O módulo Ciclo está desligado. Se quiser usá-lo, ligue-o em Ajustes.</p>
      </section>
    );
  }

  if (enabled === null) {
    return (
      <section aria-labelledby="ciclo-titulo">
        <h1 id="ciclo-titulo">Ciclo</h1>
        {loadError ? (
          <p role="alert" class="notice">
            {loadError}
          </p>
        ) : (
          <p class="muted">Carregando…</p>
        )}
      </section>
    );
  }

  const editing = form.id !== undefined;

  function patch(next: Partial<Form>): void {
    setForm((current) => ({ ...current, ...next }));
    setStatus('');
  }

  function toggleSymptom(symptom: CycleSymptom): void {
    setForm((current) => ({
      ...current,
      symptoms: current.symptoms.includes(symptom)
        ? current.symptoms.filter((s) => s !== symptom)
        : [...current.symptoms, symptom],
    }));
    setStatus('');
  }

  function resetForm(): void {
    setForm(emptyForm());
    setErrors({});
  }

  async function save(e: Event): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const found = validate(form);
    setErrors(found);
    if (found.date || found.notes) return;

    setBusy(true);
    setActionError(null);
    try {
      // Mantém a ordem da lista fechada, seja qual for a ordem dos cliques.
      const symptoms = CYCLE_SYMPTOMS.filter((s) => form.symptoms.includes(s));
      const entry: Omit<CycleEntry, 'id' | 'createdAtUtc'> & { id?: string } = {
        entryType: form.bleedingStart ? 'bleeding_start' : 'daily_log',
        occurredOn: form.date,
        symptoms,
      };
      if (form.id !== undefined) entry.id = form.id;
      if (form.energy !== '') entry.energyLevel = Number(form.energy) as EnergyLevel;
      if (form.notes !== '') entry.notes = form.notes;
      await data.cycle.save(entry, new Date().toISOString());
      resetForm();
      setStatus(editing ? 'Alterações salvas.' : 'Registro salvo.');
      await reload();
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : 'Não foi possível salvar o registro. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(entry: CycleEntry): Promise<void> {
    setBusy(true);
    setActionError(null);
    try {
      await data.cycle.remove(entry.id);
      if (form.id === entry.id) resetForm();
      setStatus('Registro removido.');
      await reload();
    } catch {
      setActionError('Não foi possível remover o registro. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  function startEdit(entry: CycleEntry): void {
    setForm(formFromEntry(entry));
    setErrors({});
    setStatus('');
    setActionError(null);
  }

  const formTitle = editing ? 'Editar registro' : 'Novo registro';

  return (
    <section aria-labelledby="ciclo-titulo">
      <h1 id="ciclo-titulo">Ciclo</h1>
      <p class="notice">
        Aqui você anota o que quiser sobre o seu ciclo. Os registros ficam cifrados neste aparelho. Este módulo é só
        descritivo: não prevê ovulação nem fase e não recomenda nada.
      </p>

      <p role="status" class="muted">
        {status}
      </p>
      {actionError && (
        <p role="alert" class="notice">
          {actionError}
        </p>
      )}

      <section aria-labelledby="ciclo-form-titulo">
        <h2 id="ciclo-form-titulo" class="section-title">
          {formTitle}
        </h2>
        <form class="form" onSubmit={save} noValidate>
          <label class="weekdays__option cycle__option">
            <input
              type="checkbox"
              checked={form.bleedingStart}
              onChange={(e) => patch({ bleedingStart: (e.currentTarget as HTMLInputElement).checked })}
            />
            Início do sangramento
          </label>

          <div class="field">
            <label for="ciclo-data">Data</label>
            <input
              id="ciclo-data"
              type="date"
              value={form.date}
              max={today()}
              aria-invalid={errors.date ? 'true' : undefined}
              aria-describedby={errors.date ? 'ciclo-data-erro' : undefined}
              onInput={(e) => patch({ date: (e.currentTarget as HTMLInputElement).value })}
            />
            {errors.date && (
              <p id="ciclo-data-erro" role="alert" class="field__error">
                {errors.date}
              </p>
            )}
          </div>

          <fieldset class="weekdays">
            <legend class="cycle__legend">Sintomas</legend>
            <div class="weekdays__options">
              {CYCLE_SYMPTOMS.map((symptom) => (
                <label key={symptom} class="weekdays__option">
                  <input
                    type="checkbox"
                    checked={form.symptoms.includes(symptom)}
                    onChange={() => toggleSymptom(symptom)}
                  />
                  {SYMPTOM_LABELS[symptom]}
                </label>
              ))}
            </div>
          </fieldset>

          <div class="field">
            <label for="ciclo-energia">Energia (1 a 5)</label>
            <select
              id="ciclo-energia"
              value={form.energy}
              onChange={(e) => patch({ energy: (e.currentTarget as HTMLSelectElement).value })}
            >
              <option value="">Não informar</option>
              {['1', '2', '3', '4', '5'].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>

          <div class="field">
            <label for="ciclo-observacao">Observação</label>
            <textarea
              id="ciclo-observacao"
              class="cycle__notes"
              rows={3}
              value={form.notes}
              aria-invalid={errors.notes ? 'true' : undefined}
              aria-describedby={errors.notes ? 'ciclo-observacao-dica ciclo-observacao-erro' : 'ciclo-observacao-dica'}
              onInput={(e) => patch({ notes: (e.currentTarget as HTMLTextAreaElement).value })}
            />
            <p id="ciclo-observacao-dica" class="field__hint">
              {`Opcional, até ${CYCLE_NOTES_MAX_LENGTH} caracteres.`}
            </p>
            {errors.notes && (
              <p id="ciclo-observacao-erro" role="alert" class="field__error">
                {errors.notes}
              </p>
            )}
          </div>

          <div class="form__actions">
            <button type="submit" class="btn btn--primary" disabled={busy}>
              {editing ? 'Salvar alterações' : 'Salvar registro'}
            </button>
            {editing && (
              <button type="button" class="btn" onClick={resetForm}>
                Cancelar edição
              </button>
            )}
          </div>
        </form>
      </section>

      <section aria-labelledby="ciclo-lista-titulo">
        <h2 id="ciclo-lista-titulo" class="section-title">
          Registros
        </h2>
        {loadError && (
          <p role="alert" class="notice">
            {loadError}
          </p>
        )}
        {entries && entries.length === 0 && <p class="empty">Nenhum registro ainda.</p>}
        {entries && entries.length > 0 && (
          <ul class="timeline">
            {entries.map((entry) => {
              const when = formatDate(entry.occurredOn);
              return (
                <li key={entry.id} class="card">
                  <div class="card__head">
                    <span class="card__when">{when}</span>
                    <span class="tag">{TYPE_LABELS[entry.entryType]}</span>
                  </div>
                  {entry.symptoms.length > 0 && (
                    <p class="card__detail">{entry.symptoms.map((s) => SYMPTOM_LABELS[s]).join(', ')}</p>
                  )}
                  {entry.energyLevel !== undefined && <p class="card__detail">{`Energia ${entry.energyLevel}`}</p>}
                  {entry.notes && <p class="card__detail cycle__entry-notes">{entry.notes}</p>}
                  <div class="card__actions">
                    <button
                      type="button"
                      class="btn"
                      disabled={busy}
                      aria-label={`Editar registro de ${when}`}
                      onClick={() => startEdit(entry)}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      class="btn"
                      disabled={busy}
                      aria-label={`Remover registro de ${when}`}
                      onClick={() => remove(entry)}
                    >
                      Remover
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
