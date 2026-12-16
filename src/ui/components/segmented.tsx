/**
 * Controle segmentado acessível (botões com `aria-pressed`, alvos ≥ 44 px),
 * usado pelos hubs Saúde e Perfil.
 */
export interface Segment<T extends string> {
  id: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  label: string;
  segments: ReadonlyArray<Segment<T>>;
  value: T;
  onChange: (id: T) => void;
}

export function Segmented<T extends string>({ label, segments: _segments, value: _value, onChange: _onChange }: SegmentedProps<T>) {
  // SCAFFOLD: substituir em T-115
  return <div role="group" aria-label={label} />;
}
