import { Segmented, type Segment } from '../components/segmented';
import type { ScreenProps } from '../tabs';
import { MedicationsScreen } from './medications';
import { NutritionScreen } from './nutrition';
import { WaterScreen } from './water';

export type HealthSegment = 'water' | 'nutrition' | 'medications';

const SEGMENTS: ReadonlyArray<Segment<HealthSegment>> = [
  { id: 'water', label: 'Água' },
  { id: 'nutrition', label: 'Alimentação' },
  { id: 'medications', label: 'Remédios' },
];

interface HealthHubProps extends ScreenProps {
  /** Segmento escolhido (a casca guarda para lembrar ao voltar à aba). */
  value: HealthSegment;
  onChange: (segment: HealthSegment) => void;
}

/**
 * Aba Saúde: segmentos Água · Alimentação · Remédios (seção 6.3 do plano, D12).
 * Cada segmento renderiza a tela já existente, com o próprio `<h1>`; o hub não acrescenta título.
 */
export function HealthHub({ data, value, onChange, refreshKey }: HealthHubProps) {
  return (
    <div class="hub">
      <Segmented label="Saúde" segments={SEGMENTS} value={value} onChange={onChange} />
      {value === 'water' && <WaterScreen data={data} refreshKey={refreshKey} />}
      {value === 'nutrition' && <NutritionScreen data={data} />}
      {value === 'medications' && <MedicationsScreen data={data} />}
    </div>
  );
}
