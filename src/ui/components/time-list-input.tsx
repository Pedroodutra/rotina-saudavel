import type { LocalTime } from '../../domain/types';

/**
 * Lê uma lista separada por vírgula, ponto e vírgula ou espaço.
 * Não valida o formato: quem chama usa as regras do domínio (`validateRule`).
 */
export function parseList(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** Horários `HH:MM` em ordem crescente (aceita "8:00" como "08:00"). */
export function parseTimeList(text: string): LocalTime[] {
  return parseList(text)
    .map((part) => (/^\d:\d\d$/.test(part) ? `0${part}` : part))
    .sort();
}

interface TimeListInputProps {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  hint?: string;
}

/** Campo de texto para vários horários, ex.: "08:00, 20:00". */
export function TimeListInput({ id, label, value, onInput, hint = 'Separe por vírgula, ex.: 08:00, 20:00' }: TimeListInputProps) {
  const hintId = `${id}-dica`;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        aria-describedby={hintId}
        onInput={(e) => onInput(e.currentTarget.value)}
      />
      <p id={hintId} class="field__hint">
        {hint}
      </p>
    </div>
  );
}
