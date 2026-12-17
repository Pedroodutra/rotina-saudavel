import { useEffect, useRef, useState } from 'preact/hooks';
import { CONSENT_TEXTS } from '../../domain/consent';
import type { DailyActivityLevel, FormulaSex } from '../../domain/energy';
import { SETUP_STEPS, validateSetupStep, type MeasuresDraft } from '../../domain/setup';
import { deviceTimeZone, utcToLocalDate } from '../../domain/time';
import type { ScreenProps } from '../tabs';
import { parseDecimalMilli } from './food-form';
import '../screens/health.css';
import '../screens/nutrition.css';
import '../screens/setup.css';

interface SetupFlowProps extends ScreenProps {
  /** Concluído (Balanço ligado) ou pulado: a casca volta para Hoje. */
  onDone: (result: 'enabled' | 'skipped') => void;
}

type MeasureStep = (typeof SETUP_STEPS)[number];
type TextStep = Extract<MeasureStep, 'height' | 'birthYear' | 'weight'>;
type ChoiceStep = Extract<MeasureStep, 'sex' | 'activity'>;

interface TextStepInfo {
  kind: 'text';
  title: string;
  label: string;
  hint: string;
  inputMode: 'decimal' | 'numeric';
  /** Texto digitado → valor do rascunho (NaN = inválido, a validação do domínio recusa). */
  parse: (text: string) => number;
}

interface ChoiceStepInfo {
  kind: 'choice';
  title: string;
  hint: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}

const SEX_OPTIONS: ReadonlyArray<{ value: FormulaSex; label: string }> = [
  { value: 'female', label: 'Feminino' },
  { value: 'male', label: 'Masculino' },
];

const ACTIVITY_OPTIONS: ReadonlyArray<{ value: DailyActivityLevel; label: string }> = [
  { value: 'mostly_sitting', label: 'Sentada a maior parte do dia (1,2)' },
  { value: 'standing_walking', label: 'Em pé ou andando (1,4)' },
  { value: 'physical_work', label: 'Trabalho físico (1,6)' },
];

/** Rótulos e limites iguais aos da tela Balanço. */
const STEP_INFO: Readonly<Record<TextStep, TextStepInfo> & Record<ChoiceStep, ChoiceStepInfo>> = {
  height: {
    kind: 'text',
    title: 'Sua altura',
    label: 'Altura (cm)',
    hint: 'Em centímetros, por exemplo 170.',
    inputMode: 'decimal',
    parse: (text) => parseDecimalMilli(text) / 1000,
  },
  birthYear: {
    kind: 'text',
    title: 'Ano de nascimento',
    label: 'Ano de nascimento',
    hint: 'Com 4 dígitos, por exemplo 1990.',
    inputMode: 'numeric',
    parse: (text) => (/^\d{4}$/.test(text) ? Number(text) : Number.NaN),
  },
  weight: {
    kind: 'text',
    title: 'Seu peso',
    label: 'Peso (kg)',
    hint: 'Em quilos, por exemplo 72,5.',
    inputMode: 'decimal',
    parse: (text) => parseDecimalMilli(text),
  },
  sex: {
    kind: 'choice',
    title: 'Sexo usado na fórmula',
    hint: 'A fórmula de Mifflin-St Jeor tem uma versão para cada sexo.',
    options: SEX_OPTIONS,
  },
  activity: {
    kind: 'choice',
    title: 'Nível de atividade do dia a dia',
    hint: 'Fora do treino. Dá para trocar quando quiser.',
    options: ACTIVITY_OPTIONS,
  },
};

/** Grava o valor aceito de um passo no rascunho (`undefined` = pulado, a chave sai). */
function withStep(draft: MeasuresDraft, step: MeasureStep, value: number | string | undefined): MeasuresDraft {
  const key = ({ height: 'heightCm', birthYear: 'birthYear', weight: 'weightGrams', sex: 'sex', activity: 'activityLevel' } as const)[step];
  const rest = Object.fromEntries(Object.entries(draft).filter(([k]) => k !== key)) as MeasuresDraft;
  return value === undefined ? rest : { ...rest, [key]: value };
}

function currentYear(): number {
  return Number(utcToLocalDate(new Date().toISOString(), deviceTimeZone()).slice(0, 4));
}

/**
 * Cadastro inicial (H17): altura, ano de nascimento, peso, sexo da fórmula e
 * nível de atividade, uma tela por vez com "Pular"; depois a explicação do
 * Balanço e o consentimento com "Ligar o Balanço" em destaque.
 * Nada é gravado antes de "Ligar o Balanço" (dados de saúde, LGPD).
 */
export function SetupFlow({ data, onDone }: SetupFlowProps) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<MeasuresDraft>({});
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Guarda síncrona: dois toques seguidos não gravam dois consentimentos.
  const sending = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const step: MeasureStep | 'consent' = SETUP_STEPS[index] ?? 'consent';

  useEffect(() => {
    titleRef.current?.focus();
  }, [index]);

  function advance(next: MeasuresDraft): void {
    setDraft(next);
    setValue('');
    setError(null);
    setIndex((i) => i + 1);
  }

  function onContinue(e: Event): void {
    e.preventDefault();
    if (step === 'consent') return;
    const info = STEP_INFO[step];
    const text = value.trim();
    if (text === '') {
      advance(withStep(draft, step, undefined));
      return;
    }
    const parsed = info.kind === 'text' ? info.parse(text) : text;
    const candidate = withStep(draft, step, parsed);
    const check = validateSetupStep(step, candidate, currentYear());
    if (!check.ok) {
      setError(check.errors.join(' '));
      return;
    }
    advance(candidate);
  }

  function onSkip(): void {
    if (step === 'consent') return;
    advance(withStep(draft, step, undefined));
  }

  async function enable(): Promise<void> {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await data.energy.enableWithMeasures(draft, new Date().toISOString(), deviceTimeZone());
    } catch {
      sending.current = false;
      setBusy(false);
      setError('Não foi possível ligar o Balanço. Tente de novo.');
      return;
    }
    onDone('enabled');
  }

  function decline(): void {
    if (sending.current) return;
    sending.current = true;
    onDone('skipped');
  }

  const progress = (
    <p class="muted setup__progress">
      {step === 'consent' ? 'Último passo' : `Passo ${index + 1} de ${SETUP_STEPS.length + 1}`}
    </p>
  );

  if (step === 'consent') {
    return (
      <section class="setup">
        {progress}
        <h2 id="setup-titulo" class="setup__title" tabIndex={-1} ref={titleRef}>
          O Balanço
        </h2>
        <ul class="setup__points">
          <li>Ele mostra uma estimativa do gasto do dia, com margem de erro, e não uma medida exata.</li>
          <li>A estimativa vem da fórmula de Mifflin-St Jeor, das suas medidas e do que você registrar de refeições e treinos.</li>
          <li>Os dados ficam só neste aparelho, cifrados.</li>
        </ul>
        <p>{CONSENT_TEXTS.energy.text}</p>
        <p class="muted">Sem ligar o Balanço, as medidas que você informou não ficam gravadas.</p>
        {error && (
          <p class="field__error" role="alert">
            {error}
          </p>
        )}
        <div class="stack">
          <button type="button" class="btn btn--primary" disabled={busy} onClick={() => void enable()}>
            Ligar o Balanço
          </button>
          <button type="button" class="btn" disabled={busy} onClick={decline}>
            Agora não
          </button>
        </div>
      </section>
    );
  }

  const info = STEP_INFO[step];
  const fieldId = `setup-${step}`;
  const errorId = `${fieldId}-erro`;
  const hintId = `${fieldId}-dica`;
  const describedBy = error ? `${errorId} ${hintId}` : hintId;

  return (
    <section class="setup">
      {progress}
      <h2 id="setup-titulo" class="setup__title" tabIndex={-1} ref={titleRef}>
        {info.title}
      </h2>
      <form class="form" onSubmit={onContinue} noValidate>
        {info.kind === 'text' ? (
          <div class="field">
            <label for={fieldId}>{info.label}</label>
            <input
              id={fieldId}
              type="text"
              inputMode={info.inputMode}
              autoComplete="off"
              value={value}
              onInput={(e) => setValue(e.currentTarget.value)}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={describedBy}
            />
            <p id={hintId} class="field__hint">
              {info.hint}
            </p>
            {error && (
              <p id={errorId} class="field__error" role="alert">
                {error}
              </p>
            )}
          </div>
        ) : (
          <fieldset class="setup__options" aria-labelledby="setup-titulo" aria-describedby={describedBy}>
            {info.options.map((o) => (
              <label key={o.value} class="setup__option">
                <input
                  type="radio"
                  name={fieldId}
                  value={o.value}
                  checked={value === o.value}
                  onChange={() => setValue(o.value)}
                />
                {o.label}
              </label>
            ))}
            <p id={hintId} class="field__hint">
              {info.hint}
            </p>
            {error && (
              <p id={errorId} class="field__error" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        )}
        <div class="form__actions">
          <button type="submit" class="btn btn--primary">
            Continuar
          </button>
          <button type="button" class="btn" onClick={onSkip}>
            Pular
          </button>
        </div>
      </form>
    </section>
  );
}
