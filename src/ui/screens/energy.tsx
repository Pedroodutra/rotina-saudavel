import { useCallback, useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../../data';
import type { EnergyDay } from '../../data/repositories/energy-repo';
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
import type { CalibrationResult, DataNeed } from '../../domain/energy-calibration';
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

/** Formulário do perfil; `key` = id do perfil vigente, para recomeçar com os valores salvos. */
function ProfileFormBlock({
  data,
  loaded,
  onSaved,
}: {
  data: DataLayer;
  loaded: Loaded;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<ProfileForm>(() => profileToForm(loaded.profile));
  const [profileError, setProfileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveProfile(e: Event): Promise<void> {
    e.preventDefault();
    setProfileError(null);
    const errors: string[] = [];
    const profile: Omit<EnergyProfile, 'id' | 'createdAtUtc'> = {
      effectiveFrom: loaded.date,
      trainingIntensity: form.intensity,
    };

    const heightText = form.height.trim();
    if (heightText !== '') {
      const milli = parseDecimalMilli(heightText);
      const cm = milli / 1000;
      if (!Number.isFinite(milli) || cm < 50 || cm > 260) errors.push('Altura em cm, entre 50 e 260 (ex.: 170).');
      else profile.heightCm = cm;
    }
    const yearText = form.birthYear.trim();
    if (yearText !== '') {
      const year = /^\d{4}$/.test(yearText) ? Number(yearText) : Number.NaN;
      const current = Number(loaded.date.slice(0, 4));
      if (!Number.isFinite(year) || year < 1900 || year > current) {
        errors.push(`Ano de nascimento com 4 dígitos, entre 1900 e ${current}.`);
      } else profile.birthYear = year;
    }
    if (form.sex !== '') profile.sex = form.sex;
    if (form.activity !== '') profile.activityLevel = form.activity;

    if (errors.length > 0) {
      setProfileError(errors.join(' '));
      return;
    }
    setBusy(true);
    try {
      await data.energy.saveProfile(profile, new Date().toISOString());
      await onSaved();
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível salvar as medidas.');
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
          />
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
          />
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
      {profileError && (
        <p class="field__error" role="alert">
          {profileError}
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

function MeasuresSection({ data, loaded, onSaved }: { data: DataLayer; loaded: Loaded; onSaved: () => Promise<void> }) {
  const [weight, setWeight] = useState('');
  const [weightDate, setWeightDate] = useState<string>(loaded.date);
  const [weightError, setWeightError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  async function registerWeight(e: Event): Promise<void> {
    e.preventDefault();
    setWeightError(null);
    const grams = parseDecimalMilli(weight);
    if (!Number.isFinite(grams) || grams < 20_000 || grams > 400_000) {
      setWeightError('Informe o peso em kg, entre 20 e 400 (ex.: 72,5).');
      return;
    }
    if (!isLocalDate(weightDate) || weightDate > loaded.date) {
      setWeightError('Escolha uma data de pesagem até hoje.');
      return;
    }
    const tz = deviceTimeZone();
    const recordedAt = weightDate === loaded.date ? new Date().toISOString() : localToUtc(weightDate, '12:00', tz).utc;
    setBusy(true);
    try {
      await data.energy.addWeight(grams, recordedAt, tz);
      setWeight('');
      await onSaved();
    } catch (err) {
      setWeightError(err instanceof Error ? err.message : 'Não foi possível registrar o peso.');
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
              aria-invalid={weightError ? 'true' : undefined}
              aria-describedby={weightError ? 'balanco-peso-erro' : undefined}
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
            />
          </div>
        </div>
        {weightError && (
          <p id="balanco-peso-erro" class="field__error" role="alert">
            {weightError}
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
          <ul class="energy__weights" aria-labelledby="balanco-pesos">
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
        onSaved={async () => {
          setProfileSaved(true);
          await onSaved();
        }}
      />
      {profileSaved && <p role="status">Medidas salvas.</p>}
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
            <dt>Balanço (estimativa)</dt>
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

function TrainingsSection({ day }: { day: EnergyDay }) {
  return (
    <section class="energy__block" aria-labelledby="balanco-treinos">
      <h2 id="balanco-treinos" class="section-title">
        Treinos do dia
      </h2>
      {day.trainings.length === 0 ? (
        <p class="muted">
          {day.weightKg === undefined && !day.estimate.ok
            ? 'O gasto do treino usa o peso; ele aparece aqui depois do primeiro peso registrado.'
            : 'Nenhum treino concluído hoje.'}
        </p>
      ) : (
        <ul class="energy__trainings">
          {day.trainings.map((t, i) => (
            <li key={t.sessionId} class="card">
              {day.trainings.length > 1 && <p class="card__title">Treino {i + 1}</p>}
              <dl class="energy__stats">
                <div>
                  <dt>Tempo de trabalho</dt>
                  <dd>{duration(t.energy.workSeconds)}</dd>
                </div>
                <div>
                  <dt>Tempo de descanso</dt>
                  <dd>{duration(t.energy.restSeconds)}</dd>
                </div>
                <div>
                  <dt>Volume</dt>
                  <dd>{int(t.energy.volumeGramReps / 1000)} kg</dd>
                </div>
                <div>
                  <dt>Gasto estimado</dt>
                  <dd>{kcalRange(t.energy.kcal)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- calibração ----------

function CalibrationSection({ day, calibration }: { day: EnergyDay; calibration: CalibrationResult }) {
  const formula = day.estimate.ok ? day.estimate.expenditure : undefined;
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
          <dt>Estimativa da fórmula</dt>
          <dd>{formula ? kcalRange(formula) : '—'}</dd>
        </div>
        {calibration.status === 'calibrated' && (
          <>
            <div>
              <dt>Gasto observado</dt>
              <dd>{kcalRange(calibration.observedKcal)}</dd>
            </div>
            <div>
              <dt>Gasto calibrado</dt>
              <dd>
                {formula
                  ? kcalRange({
                      min: formula.min * calibration.multiplier,
                      max: formula.max * calibration.multiplier,
                    })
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
      <p class="muted">Janela dos últimos 28 dias. Versão do modelo: {calibration.modelVersion}.</p>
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

  const reload = useCallback(
    async (r: Range): Promise<void> => {
      try {
        const on = await data.energy.isEnabled();
        setEnabled(on);
        if (!on) return;
        setLoaded(await loadEnergy(data, r));
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar o Balanço.');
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
      {loadError && <p class="notice">{loadError}</p>}
      {enabled && !loaded && !loadError && <p class="muted">Carregando…</p>}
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
