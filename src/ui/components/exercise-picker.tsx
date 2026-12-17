import { useId, useState } from 'preact/hooks';
import {
  EQUIPMENT_LABELS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  equipmentKindOf,
  muscleGroupOf,
  type EquipmentKind,
  type MuscleGroup,
} from '../../domain/training/muscle-groups';
import type { ExerciseDefinition } from '../../domain/training/types';
import '../screens/training.css';

interface ExercisePickerProps {
  catalog: readonly ExerciseDefinition[];
  /** Só estes grupos aparecem (vazio = todos). */
  groups: readonly MuscleGroup[];
  selectedIds: readonly string[];
  onToggle: (exercise: ExerciseDefinition) => void;
  /** Rótulo acessível da lista; não use "Exercícios" puro (já existe na tela Treino). */
  label: string;
}

const EQUIPMENT_KINDS = Object.keys(EQUIPMENT_LABELS) as EquipmentKind[];

/** Minúsculas e sem acento, para a busca ("TRÍCEPS" acha "tríceps"). */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Cada pedaço digitado precisa aparecer no nome ("supino incl" acha "Supino inclinado…"). */
function matches(name: string, tokens: readonly string[]): boolean {
  const target = plain(name);
  return tokens.every((t) => target.includes(t));
}

/** Lista separada por grupo, com busca e filtro de equipamento (H18 passo 4, H19). */
export function ExercisePicker({ catalog, groups, selectedIds, onToggle, label }: ExercisePickerProps) {
  const [query, setQuery] = useState('');
  const [equipment, setEquipment] = useState<EquipmentKind | ''>('');
  const baseId = useId();
  const searchId = `${baseId}-busca`;
  const equipmentId = `${baseId}-equipamento`;

  const wanted = new Set(groups.length > 0 ? groups : MUSCLE_GROUPS);
  const tokens = plain(query).split(/\s+/).filter((t) => t !== '');
  const selected = new Set(selectedIds);

  const byGroup = new Map<MuscleGroup, ExerciseDefinition[]>();
  for (const exercise of catalog) {
    if (exercise.archivedAt !== undefined) continue;
    const group = muscleGroupOf(exercise);
    if (group === undefined || !wanted.has(group)) continue;
    if (equipment !== '' && equipmentKindOf(exercise) !== equipment) continue;
    if (!matches(exercise.name, tokens)) continue;
    byGroup.set(group, [...(byGroup.get(group) ?? []), exercise]);
  }
  const visibleGroups = MUSCLE_GROUPS.filter((g) => (byGroup.get(g)?.length ?? 0) > 0);

  return (
    <section class="picker" aria-label={label}>
      <div class="picker__filters">
        <div class="field">
          <label for={searchId}>Buscar exercício</label>
          <input
            id={searchId}
            type="search"
            autoComplete="off"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for={equipmentId}>Equipamento</label>
          <select
            id={equipmentId}
            value={equipment}
            onChange={(e) => setEquipment(e.currentTarget.value as EquipmentKind | '')}
          >
            <option value="">Todos</option>
            {EQUIPMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {EQUIPMENT_LABELS[kind]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {visibleGroups.length === 0 ? (
        <p class="muted" role="status">
          Nenhum exercício encontrado
        </p>
      ) : (
        visibleGroups.map((group) => (
          <div key={group} class="picker__group">
            <h3 class="picker__group-title">{MUSCLE_GROUP_LABELS[group]}</h3>
            <ul class="picker__list" aria-label={`Exercícios de ${MUSCLE_GROUP_LABELS[group]}`}>
              {(byGroup.get(group) ?? []).map((exercise) => (
                <li key={exercise.id}>
                  <label class="picker__item">
                    <input type="checkbox" checked={selected.has(exercise.id)} onChange={() => onToggle(exercise)} />
                    <span>
                      {exercise.name}
                      <span class="muted"> · {EQUIPMENT_LABELS[equipmentKindOf(exercise)]}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
