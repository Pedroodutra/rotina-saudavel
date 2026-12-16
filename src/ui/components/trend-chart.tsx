/**
 * Gráfico de linhas em SVG puro (sem biblioteca, ver D13 do plano do corte 2):
 * séries de 7 ou 30 pontos, faixas min–max opcionais, eixos simples e uma
 * tabela equivalente para leitores de tela.
 */
export interface TrendPoint {
  /** Rótulo do eixo X (ex.: "16/12"). */
  label: string;
  value?: number;
  /** Faixa opcional (estimativas). */
  min?: number;
  max?: number;
}

export interface TrendSeries {
  id: string;
  name: string;
  unit: string;
  points: TrendPoint[];
}

interface TrendChartProps {
  title: string;
  series: TrendSeries[];
}

export function TrendChart({ title, series: _series }: TrendChartProps) {
  // SCAFFOLD: substituir em T-113
  return <figure aria-label={title} />;
}
