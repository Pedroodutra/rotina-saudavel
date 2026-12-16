import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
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

/** Rótulo do tipo dentro de uma frase ("Editar início do sangramento de …"). */
const TYPE_PHRASES: Record<CycleEntryType, string> = {
  bleeding_start: 'início do sangramento',
  daily_log: 'registro do dia',
};

/** Por quanto tempo o botão "Desfazer" fica na tela depois de remover. */
const UNDO_MS = 10_000;

/** Para onde levar o foco depois da próxima renderização sem ação em andamento. */
type FocusTarget = { kind: 'form' } | { kind: 'list' } | { kind: 'entry'; id: string };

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
  else if (form.date > today()) errors.date = 'A data não pode ser depois de hoje.';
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

/**
 * Descrição única de cada registro para os botões: tipo + data e, se ainda repetir
 * no mesmo dia, a posição ("registro do dia de 16/12/2026 (2º)").
 */
function entryDescriptions(entries: CycleEntry[]): Map<string, string> {
  const base = (e: CycleEntry) => `${TYPE_PHRASES[e.entryType]} de ${formatDate(e.occurredOn)}`;
  const totals = new Map<string, number>();
  for (const e of entries) totals.set(base(e), (totals.get(base(e)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const e of entries) {
    const b = base(e);
    if ((totals.get(b) ?? 0) > 1) {
      const n = (seen.get(b) ?? 0) + 1;
      seen.set(b, n);
      out.set(e.id, `${b} (${n}º)`);
    } else {
      out.set(e.id, b);
    }
  }
  return out;
}

function payloadOf(entry: CycleEntry): Omit<CycleEntry, 'id' | 'createdAtUtc'> & { id: string } {
  const payload: Omit<CycleEntry, 'id' | 'createdAtUtc'> & { id: string } = {
    id: entry.id,
    entryType: entry.entryType,
    occurredOn: entry.occurredOn,
    symptoms: [...entry.symptoms],
  };
  if (entry.energyLevel !== undefined) payload.energyLevel = entry.energyLevel;
  if (entry.notes !== undefined) payload.notes = entry.notes;
  return payload;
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
  const [removed, setRemoved] = useState<CycleEntry | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const formTitleRef = useRef<HTMLHeadingElement>(null);
  const listTitleRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndo = useCallback(() => {
    if (undoTimer.current !== null) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setRemoved(null);
  }, []);

  useEffect(
    () => () => {
      if (undoTimer.current !== null) clearTimeout(undoTimer.current);
    },
    [],
  );

  // Move o foco só depois de renderizar e com os botões já habilitados.
  useEffect(() => {
    if (!focusTarget || busy) return;
    let el: HTMLElement | null;
    if (focusTarget.kind === 'form') el = formTitleRef.current;
    else if (focusTarget.kind === 'list') el = listTitleRef.current;
    else {
      el =
        listRef.current?.querySelector<HTMLElement>(`[data-edit-id="${CSS.escape(focusTarget.id)}"]`) ??
        listTitleRef.current;
    }
    setFocusTarget(null);
    if (!el) return;
    el.focus();
    // happy-dom/jsdom podem não ter scrollIntoView.
    if (focusTarget.kind === 'form' && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, [focusTarget, busy, entries]);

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
    const editedId = form.id;
    let saved: CycleEntry;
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
      saved = await data.cycle.save(entry, new Date().toISOString());
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : 'Não foi possível salvar o registro. Tente de novo.');
      setBusy(false);
      return;
    }
    resetForm();
    setStatus('Registro salvo.');
    // Ao salvar uma edição, o foco volta ao item editado.
    if (editedId !== undefined) setFocusTarget({ kind: 'entry', id: saved.id });
    try {
      await reload();
    } catch {
      setActionError('Registro salvo, mas não foi possível atualizar a lista.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(entry: CycleEntry): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    // O foco vai para o próximo item (ou o anterior); sem nenhum, para o título "Registros".
    const list = entries ?? [];
    const index = list.findIndex((e) => e.id === entry.id);
    const neighbor = list[index + 1] ?? list[index - 1];
    try {
      await data.cycle.remove(entry.id);
    } catch {
      setActionError('Não foi possível remover o registro. Tente de novo.');
      setBusy(false);
      return;
    }
    if (form.id === entry.id) resetForm();
    setStatus('Registro removido.');
    if (undoTimer.current !== null) clearTimeout(undoTimer.current);
    setRemoved(entry);
    undoTimer.current = setTimeout(() => {
      undoTimer.current = null;
      setRemoved(null);
    }, UNDO_MS);
    setFocusTarget(neighbor ? { kind: 'entry', id: neighbor.id } : { kind: 'list' });
    try {
      await reload();
    } catch {
      setActionError('Registro removido, mas não foi possível atualizar a lista.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Regrava o registro removido com a mesma data de criação (o repositório usa `nowUtc`
   * como createdAtUtc de registro novo) e, se o repositório aceitar, com o mesmo id.
   * Hoje `save` com id recusa registro inexistente; nesse caso regrava com id novo.
   */
  async function restoreEntry(entry: CycleEntry): Promise<void> {
    try {
      await data.cycle.save(payloadOf(entry), entry.createdAtUtc);
    } catch (err) {
      if (!(err instanceof Error && /inexistente/i.test(err.message))) throw err;
      const { id: _id, ...withoutId } = payloadOf(entry);
      await data.cycle.save(withoutId, entry.createdAtUtc);
    }
  }

  async function undoRemove(): Promise<void> {
    if (busy || !removed) return;
    const entry = removed;
    setBusy(true);
    setActionError(null);
    try {
      await restoreEntry(entry);
    } catch (err) {
      setActionError(
        err instanceof Error && err.message ? err.message : 'Não foi possível desfazer a remoção. Tente de novo.',
      );
      setBusy(false);
      return;
    }
    clearUndo();
    setStatus('Registro restaurado.');
    setFocusTarget({ kind: 'entry', id: entry.id });
    try {
      await reload();
    } catch {
      setActionError('Registro restaurado, mas não foi possível atualizar a lista.');
    } finally {
      setBusy(false);
    }
  }

  function startEdit(entry: CycleEntry): void {
    setForm(formFromEntry(entry));
    setErrors({});
    setStatus('Registro carregado para edição.');
    setActionError(null);
    setFocusTarget({ kind: 'form' });
  }

  const formTitle = editing ? 'Editar registro' : 'Novo registro';
  const descriptions = entryDescriptions(entries ?? []);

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
      {removed && (
        <div class="form__actions">
          <button type="button" class="btn" disabled={busy} onClick={undoRemove}>
            Desfazer
          </button>
        </div>
      )}
      {actionError && (
        <p role="alert" class="notice">
          {actionError}
        </p>
      )}

      <section aria-labelledby="ciclo-form-titulo">
        <h2 id="ciclo-form-titulo" class="section-title" tabIndex={-1} ref={formTitleRef}>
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
        <h2 id="ciclo-lista-titulo" class="section-title" tabIndex={-1} ref={listTitleRef}>
          Registros
        </h2>
        {loadError && (
          <p role="alert" class="notice">
            {loadError}
          </p>
        )}
        {entries && entries.length === 0 && <p class="empty">Nenhum registro ainda.</p>}
        {entries && entries.length > 0 && (
          <ul class="timeline" ref={listRef}>
            {entries.map((entry) => {
              const when = formatDate(entry.occurredOn);
              const description = descriptions.get(entry.id) ?? `registro de ${when}`;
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
                      data-edit-id={entry.id}
                      aria-label={`Editar ${description}`}
                      onClick={() => startEdit(entry)}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      class="btn"
                      disabled={busy}
                      aria-label={`Remover ${description}`}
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
