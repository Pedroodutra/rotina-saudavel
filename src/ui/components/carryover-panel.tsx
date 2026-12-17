import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { PlanExercise, TrainingDay } from '../../domain/training/types';

interface CarryoverPanelProps {
  /** Exercícios que ficaram faltando, com o nome para exibir. */
  missing: ReadonlyArray<{ exercise: PlanExercise; name: string }>;
  /** Próximos treinos deste ciclo (nunca o mesmo, nunca o próximo ciclo). */
  targets: readonly TrainingDay[];
  onSave: (choices: ReadonlyArray<{ exercise: PlanExercise; toDayId: string }>) => void;
}

/** Valor do <select> para "não passar". */
const KEEP = '';

/** Treinos que ainda não têm o exercício (senão as séries contariam duas vezes). */
function targetsFor(exercise: PlanExercise, targets: readonly TrainingDay[]): TrainingDay[] {
  return targets.filter((day) => !day.exercises.some((e) => e.exerciseId === exercise.exerciseId));
}

/**
 * "Você não fez: X, Y. Quer passar para outro treino deste ciclo?" (H20).
 * Região (não diálogo), depois de concluir; "não passar" é o padrão. Ao aparecer,
 * o foco vai para o título (o botão "Confirmar" do diálogo acabou de sair da tela).
 */
export function CarryoverPanel({ missing, targets, onSave }: CarryoverPanelProps) {
  const baseId = useId();
  const [choices, setChoices] = useState<Record<number, string>>({});
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const names = missing.map((m) => m.name).join(', ');
  const options = missing.map((m) => targetsFor(m.exercise, targets));
  const anyTarget = options.some((o) => o.length > 0);

  function save(event: Event): void {
    event.preventDefault();
    onSave(
      missing.flatMap((m, index) => {
        const toDayId = choices[index] ?? KEEP;
        return toDayId === KEEP ? [] : [{ exercise: m.exercise, toDayId }];
      }),
    );
  }

  return (
    <section class="card carryover" aria-labelledby={`${baseId}-titulo`}>
      <h2 id={`${baseId}-titulo`} class="carryover__title" tabIndex={-1} ref={titleRef}>
        Você não fez: {names}
      </h2>
      {anyTarget ? (
        <form class="carryover__form" onSubmit={save}>
          <p>Quer passar para outro treino deste ciclo?</p>
          {missing.map((m, index) => {
            const dayOptions = options[index] ?? [];
            if (dayOptions.length === 0) return null;
            const id = `${baseId}-destino-${index}`;
            return (
              <label key={`${m.exercise.exerciseId}-${index}`} class="field" for={id}>
                <span>{m.name}: passar para</span>
                <select
                  id={id}
                  value={choices[index] ?? KEEP}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setChoices((prev) => ({ ...prev, [index]: value }));
                  }}
                >
                  <option value={KEEP}>Não passar</option>
                  {dayOptions.map((day) => (
                    <option key={day.id} value={day.id}>
                      {day.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <button type="submit" class="btn btn--primary">
            Salvar
          </button>
        </form>
      ) : (
        <>
          <p class="muted">Não há outro treino neste ciclo para receber esses exercícios.</p>
          <button type="button" class="btn" onClick={() => onSave([])}>
            Entendi
          </button>
        </>
      )}
    </section>
  );
}
