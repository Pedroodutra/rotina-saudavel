import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { EnergyDay, EnergyTrainingBreakdown } from '../../data/repositories/energy-repo';
import {
  ENERGY_MODEL_VERSION,
  MET_SOURCE,
  REE_MARGIN,
  TRAINING_MARGIN,
  type DailyActivityLevel,
  type EnergyProfile,
  type FormulaSex,
  type KcalRange,
  type MissingInput,
  type TrainingIntensity,
  type WeightLog,
} from '../../domain/energy';
import {
  CALIBRATION_WINDOW_DAYS,
  K_BOUNDS,
  calibratedRange,
  type CalibrationResult,
  type DataNeed,
} from '../../domain/energy-calibration';
import { deviceTimeZone, isLocalDate, localToUtc, utcToLocalDate } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import { formatMilli, parseDecimalMilli } from '../components/food-form';
import { TrendChart, type TrendSeries } from '../components/trend-chart';
import type { ScreenProps } from '../tabs';
import './health.css';
import './energy.css';

// ---------- formatação (pt-BR) ----------

const intFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** Inteiro arredondado em pt-BR, sem "-0". */
function int(n: number): string {
  return intFormat.format(Math.round(n) || 0);
}

/** "1.900–2.300 kcal". */
function kcalRange(range: KcalRange): string {
  return `${int(range.min)}–${int(range.max)} kcal`;
}

const decimalFormat = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

/** "0,7", "1,3", "0,95". */
function decimal(n: number): string {
  return decimalFormat.format(n);
}

/** "±10%" a partir de uma margem relativa (0,1). */
function percentMargin(relative: number): string {
  return `±${int(relative * 100)}%`;
}

/** "de -400 a -100 kcal" (usada só para o balanço). */
function kcalFromTo(range: KcalRange): string {
  return `de ${int(range.min)} a ${int(range.max)} kcal`;
}

function duration(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;
  const min = Math.floor(total / 60);
  const s = total % 60;
  return s === 0 ? `${min} min` : `${min} min ${s} s`;
}

function shortDate(date: LocalDate): string {
  const [, m, d] = date.split('-');
  return `${d}/${m}`;
}

function longDate(date: LocalDate): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

function datesList(dates: readonly LocalDate[]): string {
  const parts = dates.map(shortDate);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
}

function todayLocal(): LocalDate {
  return utcToLocalDate(new Date().toISOString(), deviceTimeZone());
}

// ---------- rótulos ----------

const SEX_LABELS: Record<FormulaSex, string> = {
  female: 'Feminino',
  male: 'Masculino',
};

const ACTIVITY_LABELS: Record<DailyActivityLevel, string> = {
  mostly_sitting: 'Sentada a maior parte do dia (1,2)',
  standing_walking: 'Em pé ou andando (1,4)',
  physical_work: 'Trabalho físico (1,6)',
};

const INTENSITY_LABELS: Record<TrainingIntensity, string> = {
  light: 'Leve',
  moderate: 'Moderada',
  vigorous: 'Vigorosa',
};

const MISSING_LABELS: Record<MissingInput, string> = {
  weight: 'Peso',
  height: 'Altura',
  birthYear: 'Ano de nascimento',
  sex: 'Sexo usado na fórmula',
  activityLevel: 'Nível de atividade do dia a dia',
};

/** Texto neutro, sem cobrança, para cada dado útil à calibração. */
function needText(need: DataNeed): string {
  switch (need.kind) {
    case 'complete_profile':
      return 'Complete as medidas pessoais para a fórmula servir de ponto de partida.';
    case 'weigh_in':
      return `Registre o peso ${need.missingThisWeek} ${need.missingThisWeek === 1 ? 'vez' : 'vezes'} esta semana.`;
    case 'mark_days_complete':
      return `Marque se as refeições de ${datesList(need.pendingDates)} estão completas (botão "dia completo" em Alimentação).`;
    case 'more_valid_days':
      return need.remaining === 1
        ? 'Falta 1 dia válido (com o dia completo marcado) para a primeira calibração.'
        : `Faltam ${need.remaining} dias válidos (com o dia completo marcado) para a primeira calibração.`;
    case 'more_weigh_ins':
      return need.remaining === 1
        ? 'Falta 1 pesagem nos últimos 28 dias.'
        : `Faltam ${need.remaining} pesagens nos últimos 28 dias.`;
    case 'spread_weigh_ins':
      return `Distribua as pesagens por mais ${need.daysRemaining} ${need.daysRemaining === 1 ? 'dia' : 'dias'}, para a primeira e a última ficarem mais afastadas.`;
  }
}

// ---------- carga ----------

type Range = 7 | 30;

interface Loaded {
  date: LocalDate;
  weights: WeightLog[];
  profile?: EnergyProfile;
  day: EnergyDay;
  calibration: CalibrationResult;
  history: EnergyDay[];
}

async function loadEnergy(data: DataLayer, range: Range): Promise<Loaded> {
  const date = todayLocal();
  const repo = data.energy;
  const [weights, profile, day, calibration, history] = await Promise.all([
    repo.listWeights(),
    repo.currentProfile(date),
    repo.day(date),
    repo.calibration(date),
    repo.history(date, range),
  ]);
  const loaded: Loaded = { date, weights, day, calibration, history };
  if (profile) loaded.profile = profile;
  return loaded;
}

// ---------- medidas ----------

interface ProfileForm {
  height: string;
  birthYear: string;
  sex: FormulaSex | '';
  activity: DailyActivityLevel | '';
  intensity: TrainingIntensity;
}

function profileToForm(p: EnergyProfile | undefined): ProfileForm {
  return {
    height: p?.heightCm !== undefined ? String(p.heightCm).replace('.', ',') : '',
    birthYear: p?.birthYear !== undefined ? String(p.birthYear) : '',
    sex: p?.sex ?? '',
    activity: p?.activityLevel ?? '',
    intensity: p?.trainingIntensity ?? 'moderate',
  };
}

interface ProfileErrors {
  height?: string;
  birthYear?: string;
  /** Falha ao gravar (texto amigável, nunca a mensagem crua do erro). */
  general?: string;
}

/** Formulário do perfil; `key` = id do perfil vigente, para recomeçar com os valores salvos. */
function ProfileFormBlock({
  data,
  loaded,
  onStart,
  onSaved,
}: {
  data: DataLayer;
  loaded: Loaded;
  /** Chamado no início de cada tentativa de salvar (limpa avisos anteriores). */
  onStart: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<ProfileForm>(() => profileToForm(loaded.profile));
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [busy, setBusy] = useState(false);

  async function saveProfile(e: Event): Promise<void> {
    e.preventDefault();
    onStart();
    setErrors({});
    const found: ProfileErrors = {};
    const profile: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
      effectiveFrom: loaded.date,
      trainingIntensity: form.intensity,
    };

    const heightText = form.height.trim();
    if (heightText !== '') {
      const milli = parseDecimalMilli(heightText);
      const cm = milli / 1000;
      if (!Number.isFinite(milli) || cm < 50 || cm > 260) found.height = 'Altura em cm, entre 50 e 260 (ex.: 170).';
      else profile.heightCm = cm;
    }
    const yearText = form.birthYear.trim();
    if (yearText !== '') {
      const year = /^\d{4}$/.test(yearText) ? Number(yearText) : Number.NaN;
      const current = Number(loaded.date.slice(0, 4));
      if (!Number.isFinite(year) || year < 1900 || year > current) {
        found.birthYear = `Ano de nascimento com 4 dígitos, entre 1900 e ${current}.`;
      } else profile.birthYear = year;
    }
    if (form.sex !== '') profile.sex = form.sex;
    if (form.activity !== '') profile.activityLevel = form.activity;

    if (found.height || found.birthYear) {
      setErrors(found);
      return;
    }
    setBusy(true);
    try {
      await data.energy.saveProfile(profile, new Date().toISOString());
      await onSaved();
    } catch {
      setErrors({ general: 'Não foi possível salvar as medidas. Tente de novo.' });
    } finally {
      setBusy(false);
    }
  }

  const set = (field: keyof ProfileForm) => (e: Event) => {
    const value = (e.currentTarget as HTMLInputElement | HTMLSelectElement).value;
    setForm((current) => ({ ...current, [field]: value }));
  };

  return (
    <form class="form" onSubmit={saveProfile} noValidate>
      <div class="form__row">
        <div class="field">
          <label for="balanco-altura">Altura (cm)</label>
          <input
            id="balanco-altura"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={form.height}
            onInput={set('height')}
            aria-invalid={errors.height ? 'true' : undefined}
            aria-describedby={errors.height ? 'balanco-altura-erro' : undefined}
          />
          {errors.height && (
            <p id="balanco-altura-erro" class="field__error" role="alert">
              {errors.height}
            </p>
          )}
        </div>
        <div class="field">
          <label for="balanco-ano">Ano de nascimento</label>
          <input
            id="balanco-ano"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={form.birthYear}
            onInput={set('birthYear')}
            aria-invalid={errors.birthYear ? 'true' : undefined}
            aria-describedby={errors.birthYear ? 'balanco-ano-erro' : undefined}
          />
          {errors.birthYear && (
            <p id="balanco-ano-erro" class="field__error" role="alert">
              {errors.birthYear}
            </p>
          )}
        </div>
      </div>
      <div class="field">
        <label for="balanco-sexo">Sexo usado na fórmula</label>
        <select id="balanco-sexo" value={form.sex} onChange={set('sex')}>
          <option value="">Não informado</option>
          {(Object.keys(SEX_LABELS) as FormulaSex[]).map((s) => (
            <option key={s} value={s}>
              {SEX_LABELS[s]}
            </option>
          ))}
        </select>
        <p class="field__hint">A fórmula de Mifflin-St Jeor tem uma versão para cada sexo.</p>
      </div>
      <div class="field">
        <label for="balanco-atividade">Nível de atividade do dia a dia</label>
        <select id="balanco-atividade" value={form.activity} onChange={set('activity')}>
          <option value="">Não informado</option>
          {(Object.keys(ACTIVITY_LABELS) as DailyActivityLevel[]).map((a) => (
            <option key={a} value={a}>
              {ACTIVITY_LABELS[a]}
            </option>
          ))}
        </select>
        <p class="field__hint">Fora do treino. Dá para trocar quando quiser.</p>
      </div>
      <div class="field">
        <label for="balanco-intensidade">Intensidade do treino</label>
        <select id="balanco-intensidade" value={form.intensity} onChange={set('intensity')}>
          {(Object.keys(INTENSITY_LABELS) as TrainingIntensity[]).map((t) => (
            <option key={t} value={t}>
              {INTENSITY_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      {errors.general && (
        <p class="field__error" role="alert">
          {errors.general}
        </p>
      )}
      <div class="form__actions">
        <button type="submit" class="btn btn--primary" disabled={busy}>
          Salvar medidas
        </button>
      </div>
    </form>
  );
}

/** Erro do registro de peso e o campo a marcar (`general` = falha ao gravar). */
interface WeightError {
  field: 'weight' | 'date' | 'general';
  text: string;
}

function MeasuresSection({ data, loaded, onSaved }: { data: DataLayer; loaded: Loaded; onSaved: () => Promise<void> }) {
  const [weight, setWeight] = useState('');
  const [weightDate, setWeightDate] = useState<string>(loaded.date);
  const [weightError, setWeightError] = useState<WeightError | null>(null);
  const [busy, setBusy] = useState(false);
  /** Aviso da última ação concluída; some na próxima ação. */
  const [status, setStatus] = useState<string | null>(null);

  async function registerWeight(e: Event): Promise<void> {
    e.preventDefault();
    setStatus(null);
    setWeightError(null);
    const grams = parseDecimalMilli(weight);
    if (!Number.isFinite(grams) || grams < 20_000 || grams > 400_000) {
      setWeightError({ field: 'weight', text: 'Informe o peso em kg, entre 20 e 400 (ex.: 72,5).' });
      return;
    }
    if (!isLocalDate(weightDate) || weightDate > loaded.date) {
      setWeightError({ field: 'date', text: 'Escolha uma data de pesagem até hoje.' });
      return;
    }
    const tz = deviceTimeZone();
    const recordedAt = weightDate === loaded.date ? new Date().toISOString() : localToUtc(weightDate, '12:00', tz).utc;
    setBusy(true);
    try {
      await data.energy.addWeight(grams, recordedAt, tz);
      setWeight('');
      setStatus('Peso registrado.');
      await onSaved();
    } catch {
      setWeightError({ field: 'general', text: 'Não foi possível registrar o peso. Tente de novo.' });
    } finally {
      setBusy(false);
    }
  }

  const recent = [...loaded.weights].reverse().slice(0, 30);
  return (
    <section class="energy__block" aria-labelledby="balanco-medidas">
      <h2 id="balanco-medidas" class="section-title">
        Medidas
      </h2>
      <p class="muted">Tudo é opcional e fica cifrado no aparelho.</p>

      <form class="form" onSubmit={registerWeight} noValidate>
        <div class="form__row">
          <div class="field">
            <label for="balanco-peso">Peso (kg)</label>
            <input
              id="balanco-peso"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={weight}
              onInput={(e) => setWeight((e.currentTarget as HTMLInputElement).value)}
              aria-invalid={weightError?.field === 'weight' ? 'true' : undefined}
              aria-describedby={weightError?.field === 'weight' ? 'balanco-peso-erro' : undefined}
            />
          </div>
          <div class="field">
            <label for="balanco-peso-data">Data da pesagem</label>
            <input
              id="balanco-peso-data"
              type="date"
              max={loaded.date}
              value={weightDate}
              onInput={(e) => setWeightDate((e.currentTarget as HTMLInputElement).value)}
              aria-invalid={weightError?.field === 'date' ? 'true' : undefined}
              aria-describedby={weightError?.field === 'date' ? 'balanco-peso-erro' : undefined}
            />
          </div>
        </div>
        {weightError && (
          <p id="balanco-peso-erro" class="field__error" role="alert">
            {weightError.text}
          </p>
        )}
        <div class="form__actions">
          <button type="submit" class="btn btn--primary" disabled={busy}>
            Registrar peso
          </button>
        </div>
      </form>

      {recent.length > 0 ? (
        <>
          <h3 id="balanco-pesos" class="energy__subtitle">
            Histórico de peso
          </h3>
          <ul class="energy__weights" aria-labelledby="balanco-pesos" tabIndex={0}>
            {recent.map((w) => (
              <li key={w.id}>
                <span>{longDate(w.localDate)}</span>
                <span class="energy__num">{formatMilli(w.weightGrams)} kg</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p class="muted">Nenhum peso registrado.</p>
      )}

      <ProfileFormBlock
        key={loaded.profile?.id ?? 'sem-perfil'}
        data={data}
        loaded={loaded}
        onStart={() => setStatus(null)}
        onSaved={async () => {
          setStatus('Medidas salvas.');
          await onSaved();
        }}
      />
      <p role="status" class="muted">
        {status ?? ''}
      </p>
    </section>
  );
}

// ---------- o que falta ----------

function MissingSection({ missing }: { missing: readonly MissingInput[] }) {
  return (
    <section class="energy__block notice" aria-labelledby="balanco-falta">
      <h2 id="balanco-falta" class="section-title">
        O que falta para calcular
      </h2>
      <p>Com estes dados, a estimativa do gasto passa a aparecer:</p>
      <ul class="energy__list">
        {missing.map((m) => (
          <li key={m}>{MISSING_LABELS[m]}</li>
        ))}
      </ul>
    </section>
  );
}

// ---------- balanço do dia ----------

function DaySection({ day }: { day: EnergyDay }) {
  const { estimate, balance } = day;
  const noMeals = balance.status === 'incomplete_intake';
  const notMarked = day.intakeKcal !== undefined && !day.intakeComplete;
  return (
    <section class="energy__block" aria-labelledby="balanco-dia">
      <h2 id="balanco-dia" class="section-title">
        Balanço do dia
      </h2>
      <dl class="energy__stats">
        <div>
          <dt>Ingestão informada</dt>
          <dd>{day.intakeKcal !== undefined ? `${int(day.intakeKcal)} kcal` : '—'}</dd>
        </div>
        <div>
          <dt>Gasto estimado</dt>
          <dd>{estimate.ok ? kcalRange(estimate.expenditure) : '—'}</dd>
        </div>
        {balance.status === 'estimate' && (
          <div>
            <dt>{notMarked ? 'Balanço (estimativa parcial: dia não marcado como completo)' : 'Balanço (estimativa)'}</dt>
            <dd>{kcalFromTo(balance.balance)}</dd>
          </div>
        )}
      </dl>
      {balance.status === 'estimate' && (
        <p class="muted">Ingestão informada menos o gasto estimado, como faixa pelas margens da fórmula.</p>
      )}
      {noMeals && (
        <p class="energy__note">Ingestão incompleta: nenhuma refeição registrada hoje, então não há balanço do dia.</p>
      )}
      {notMarked && (
        <p class="energy__note">Ingestão incompleta: o dia ainda não foi marcado como "dia completo" em Alimentação.</p>
      )}
      {balance.status === 'missing_inputs' && (
        <p class="muted">O balanço aparece quando as medidas pessoais estiverem completas.</p>
      )}
    </section>
  );
}

// ---------- treinos ----------

/** Trabalho, descanso e volume: comuns aos treinos com e sem kcal. */
function TrainingStats({ breakdown, kcal }: { breakdown: Omit<EnergyTrainingBreakdown, 'sessionId'>; kcal: string }) {
  return (
    <dl class="energy__stats">
      <div>
        <dt>Tempo de trabalho</dt>
        <dd>{duration(breakdown.workSeconds)}</dd>
      </div>
      <div>
        <dt>Tempo de descanso</dt>
        <dd>{duration(breakdown.restSeconds)}</dd>
      </div>
      <div>
        <dt>Volume</dt>
        <dd>{int(breakdown.volumeGramReps / 1000)} kg</dd>
      </div>
      <div>
        <dt>Gasto estimado</dt>
        <dd>{kcal}</dd>
      </div>
    </dl>
  );
}

/**
 * Treinos concluídos do dia. Com peso vigente vêm em `trainings` (com kcal);
 * sem nenhum peso registrado até o dia, o repositório manda só o detalhamento
 * em `trainingsWithoutKcal`. `day.weightKg` é o peso registrado NAQUELE dia e
 * não decide nada aqui.
 */
function TrainingsSection({ day }: { day: EnergyDay }) {
  const withoutKcal = day.trainingsWithoutKcal ?? [];
  const items =
    day.trainings.length > 0
      ? day.trainings.map((t) => ({ id: t.sessionId, breakdown: t.energy, kcal: kcalRange(t.energy.kcal) }))
      : withoutKcal.map((t) => ({ id: t.sessionId, breakdown: t, kcal: 'aparece depois do primeiro peso registrado' }));
  return (
    <section class="energy__block" aria-labelledby="balanco-treinos">
      <h2 id="balanco-treinos" class="section-title">
        Treinos do dia
      </h2>
      {items.length === 0 ? (
        <p class="muted">Nenhum treino concluído hoje.</p>
      ) : (
        <>
          {day.trainings.length === 0 && (
            <p class="muted">kcal: aparece depois do primeiro peso registrado (o gasto do treino usa o peso).</p>
          )}
          <ul class="energy__trainings">
            {items.map((t, i) => (
              <li key={t.id} class="card">
                {items.length > 1 && <p class="card__title">Treino {i + 1}</p>}
                <TrainingStats breakdown={t.breakdown} kcal={t.kcal} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------- calibração ----------

function CalibrationSection({ day, calibration }: { day: EnergyDay; calibration: CalibrationResult }) {
  // As margens da fórmula (±10% repouso, ±25% treino) são simétricas: o ponto é o meio da faixa.
  const formula = day.estimate.ok
    ? { ...day.estimate.expenditure, point: (day.estimate.expenditure.min + day.estimate.expenditure.max) / 2 }
    : undefined;
  const calibrated = formula ? calibratedRange(formula, calibration) : undefined;
  return (
    <section class="energy__block" aria-labelledby="balanco-calibracao">
      <h2 id="balanco-calibracao" class="section-title">
        Calibração
      </h2>
      <p class="muted">
        Com o tempo, o app compara a ingestão informada com a tendência do peso e ajusta a estimativa da fórmula para
        você.
      </p>
      {calibration.status === 'insufficient_data' && (
        <p>Ainda não há dados suficientes para calibrar; por enquanto vale só a estimativa da fórmula.</p>
      )}
      <dl class="energy__stats">
        <div>
          <dt>Estimativa da fórmula (hoje)</dt>
          <dd>{formula ? `${kcalRange(formula)}, faixa aproximada` : '—'}</dd>
        </div>
        {calibration.status === 'calibrated' && (
          <>
            <div>
              <dt>Gasto observado (média de {CALIBRATION_WINDOW_DAYS} dias)</dt>
              <dd>{kcalRange(calibration.observedKcal)}, faixa aproximada</dd>
            </div>
            <div>
              <dt>Gasto calibrado (hoje)</dt>
              <dd>
                {calibrated
                  ? `${kcalRange(calibrated)}, faixa aproximada (${percentMargin(calibrated.relativeMargin)})`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Confiança (w)</dt>
              <dd>{int(calibration.w * 100)}%</dd>
            </div>
          </>
        )}
        <div>
          <dt>Dias válidos</dt>
          <dd>{calibration.validDays}</dd>
        </div>
        <div>
          <dt>Pesagens usadas</dt>
          <dd>{calibration.weighIns}</dd>
        </div>
      </dl>
      {calibration.status === 'calibrated' && (
        <>
          <p class="muted">
            Fórmula e calibrado são de hoje (incluem o treino do dia); o observado é a média dos dias da janela. Não são a
            mesma grandeza.
          </p>
          <p class="muted">
            {`Conta: calibrado = fórmula × (w·k + 1 − w) = fórmula × ${decimal(calibration.multiplier)}, com k limitado entre ${decimal(K_BOUNDS.min)} e ${decimal(K_BOUNDS.max)}`}
            {formula &&
              ` (${kcalRange({ min: formula.min * calibration.multiplier, max: formula.max * calibration.multiplier })} só com o multiplicador)`}
            ; a margem mistura a da fórmula e a do observado, pesadas por w, e só encolhe quando o observado é mais
            estreito.
          </p>
          {calibrated?.kLimited && (
            <p class="energy__note">
              {`A diferença entre o observado e a fórmula passou do limite do ajuste; o cálculo usa k = ${decimal(calibration.k)}, o limite.`}
            </p>
          )}
        </>
      )}
      <p class="muted">
        Janela dos últimos {CALIBRATION_WINDOW_DAYS} dias. Versão do modelo: {calibration.modelVersion}.
      </p>
      {calibration.needs.length > 0 && (
        <>
          <h3 id="balanco-melhorar" class="energy__subtitle">
            Para melhorar a estimativa
          </h3>
          <ul class="energy__list" aria-labelledby="balanco-melhorar">
            {calibration.needs.map((need) => (
              <li key={need.kind}>{needText(need)}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------- histórico ----------

function historySeries(history: readonly EnergyDay[]): TrendSeries[] {
  return [
    {
      id: 'intake',
      name: 'Ingestão informada',
      unit: 'kcal',
      points: history.map((d) =>
        d.intakeKcal !== undefined
          ? { label: shortDate(d.localDate), value: d.intakeKcal }
          : { label: shortDate(d.localDate) },
      ),
    },
    {
      id: 'expenditure',
      name: 'Gasto estimado',
      unit: 'kcal',
      points: history.map((d) =>
        d.estimate.ok
          ? {
              label: shortDate(d.localDate),
              min: d.estimate.expenditure.min,
              max: d.estimate.expenditure.max,
            }
          : { label: shortDate(d.localDate) },
      ),
    },
    {
      id: 'weight',
      name: 'Peso',
      unit: 'kg',
      points: history.map((d) =>
        d.weightKg !== undefined
          ? { label: shortDate(d.localDate), value: d.weightKg }
          : { label: shortDate(d.localDate) },
      ),
    },
  ];
}

function HistorySection({
  range,
  history,
  onRange,
}: {
  range: Range;
  history: EnergyDay[];
  onRange: (r: Range) => void;
}) {
  return (
    <section class="energy__block" aria-labelledby="balanco-historico">
      <h2 id="balanco-historico" class="section-title">
        Histórico
      </h2>
      <div class="energy__range" role="group" aria-label="Período do histórico">
        {([7, 30] as const).map((r) => (
          <button
            key={r}
            type="button"
            class="btn"
            aria-pressed={range === r ? 'true' : 'false'}
            onClick={() => onRange(r)}
          >
            {r} dias
          </button>
        ))}
      </div>
      <p class="muted">Ingestão informada, gasto estimado (faixa) e o peso registrado, lado a lado.</p>
      <TrendChart title={`Histórico de ${range} dias`} series={historySeries(history)} />
    </section>
  );
}

// ---------- como calculamos ----------

function MethodSection({ day }: { day: EnergyDay }) {
  return (
    <section class="energy__block" aria-labelledby="balanco-como">
      <h2 id="balanco-como" class="section-title">
        Como calculamos
      </h2>
      <ul class="energy__list">
        <li>
          Gasto em repouso pela fórmula de Mifflin-St Jeor, multiplicado pelo fator do nível de atividade do dia a dia
          (1,2, 1,4 ou 1,6). Margem de ±{REE_MARGIN * 100}%.
        </li>
        <li>
          Treino por séries: tempo de trabalho e de descanso real, com MET da tabela do Compendium. Margem de ±
          {TRAINING_MARGIN * 100}%.
        </li>
        <li>Fonte do MET: {MET_SOURCE}</li>
        <li>Versão do modelo: {ENERGY_MODEL_VERSION}</li>
      </ul>
      {day.estimate.ok && (
        <>
          <h3 id="balanco-premissas" class="energy__subtitle">
            Premissas de hoje
          </h3>
          <ul class="energy__list" aria-labelledby="balanco-premissas">
            {day.estimate.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      )}
      <p class="energy__note">
        Estimativas populacionais podem errar bastante para uma pessoa; condições de saúde, gravidez/lactação ou
        orientação profissional prevalecem.
      </p>
    </section>
  );
}

// ---------- tela ----------

/** Balanço e medidas (H15): peso, medidas, estimativa com faixa, fonte, premissas e versão; gráfico 7/30 dias. */
export function EnergyScreen({ data }: ScreenProps) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [range, setRange] = useState<Range>(7);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  /** Número da última requisição: respostas de requisições anteriores são ignoradas (ex.: 7 → 30 → 7 rápido). */
  const lastRequest = useRef(0);

  const reload = useCallback(
    async (r: Range): Promise<void> => {
      const request = ++lastRequest.current;
      const isCurrent = () => request === lastRequest.current;
      try {
        const on = await data.energy.isEnabled();
        if (!isCurrent()) return;
        setEnabled(on);
        if (!on) return;
        const result = await loadEnergy(data, r);
        if (!isCurrent()) return;
        setLoaded(result);
        setLoadError(null);
      } catch {
        if (isCurrent()) setLoadError('Não foi possível carregar o Balanço. Tente abrir a tela de novo.');
      }
    },
    [data],
  );

  useEffect(() => {
    void reload(range);
  }, [reload, range]);

  return (
    <section class="energy" aria-labelledby="balanco-titulo">
      <h1 id="balanco-titulo">Balanço</h1>
      {enabled === false && (
        <div class="notice">
          <p>O Balanço está desligado.</p>
          <p>
            Ele estima o gasto de energia do dia a partir das suas medidas e dos treinos e compara com a ingestão
            informada, sempre como faixa e com a fonte da fórmula.
          </p>
          <p>Para ligar, abra Ajustes, na parte de módulos opcionais.</p>
        </div>
      )}
      {loadError && (
        <p class="notice" role="alert">
          {loadError}
        </p>
      )}
      {(enabled === null || (enabled && !loaded)) && !loadError && <p class="muted">Carregando…</p>}
      {enabled && loaded && (
        <>
          <p class="muted">Tudo aqui é estimativa, mostrada como faixa, com fonte e margem de erro.</p>
          <MeasuresSection data={data} loaded={loaded} onSaved={() => reload(range)} />
          {!loaded.day.estimate.ok && <MissingSection missing={loaded.day.estimate.missing} />}
          <DaySection day={loaded.day} />
          <TrainingsSection day={loaded.day} />
          <CalibrationSection day={loaded.day} calibration={loaded.calibration} />
          <HistorySection range={range} history={loaded.history} onRange={setRange} />
          <MethodSection day={loaded.day} />
        </>
      )}
    </section>
  );
}
