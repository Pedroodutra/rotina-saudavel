/**
 * Controle segmentado acessível (botões com `aria-pressed`, alvos ≥ 44 px),
 * usado pelos hubs Saúde e Perfil. É controlado: quem guarda o valor é o pai.
 */
export interface Segment<T extends string> {
  id: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  label: string;
  segments: ReadonlyArray<Segment<T>>;
  /** `null`: nenhum segmento escolhido (outra vista ocupa o lugar, como a Evolução). */
  value: T | null;
  onChange: (id: T) => void;
}

export function Segmented<T extends string>({ label, segments, value, onChange }: SegmentedProps<T>) {
  return (
    <div class="segmented" role="group" aria-label={label}>
      {segments.map((s) => (
        <button
          key={s.id}
          type="button"
          class="segmented__option"
          aria-pressed={s.id === value ? 'true' : 'false'}
          onClick={() => onChange(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
