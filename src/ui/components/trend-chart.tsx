/**
 * Gráfico de linhas em SVG puro (sem biblioteca, ver D13 do plano do corte 2):
 * séries de 7 ou 30 pontos, faixas min–max opcionais, eixos simples e uma
 * tabela equivalente para leitores de tela.
 *
 * Cores: só tokens neutros do tema (texto, texto suave, borda), que já têm
 * contraste no claro e no escuro. As séries se distinguem pelo traço
 * (contínuo/tracejado) e pelo marcador (círculo/quadrado), nunca por cor de
 * "bom/ruim".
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

const WIDTH = 340;
const HEIGHT = 200;
const PAD = { top: 12, right: 52, bottom: 28, left: 52 };
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;

/** Estilos de traço por posição da série (sem cor semântica). */
const STROKES: ReadonlyArray<{
  color: string;
  dash?: string;
  marker: 'circle' | 'square';
}> = [
  { color: 'var(--cor-texto)', marker: 'circle' },
  { color: 'var(--cor-texto-suave)', dash: '6 4', marker: 'square' },
  { color: 'var(--cor-texto)', dash: '2 3', marker: 'circle' },
  { color: 'var(--cor-texto-suave)', marker: 'square' },
];
const BAND_FILL = 'var(--cor-texto-suave)';

function isNum(n: number | undefined): n is number {
  return n !== undefined && Number.isFinite(n);
}

const formatters = new Map<number, Intl.NumberFormat>();
function formatterFor(digits: number): Intl.NumberFormat {
  let f = formatters.get(digits);
  if (!f) {
    f = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits });
    formatters.set(digits, f);
  }
  return f;
}

/** Número em pt-BR: kg com 1 casa, o resto inteiro. Nunca "-0". */
export function formatTrendValue(value: number, unit: string): string {
  const digits = unit === 'kg' ? 1 : 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor || 0;
  return formatterFor(digits).format(rounded);
}

function cellText(point: TrendPoint | undefined, series: TrendSeries): string {
  if (!point) return '—';
  if (isNum(point.value)) return formatTrendValue(point.value, series.unit);
  if (isNum(point.min) && isNum(point.max)) {
    return `${formatTrendValue(point.min, series.unit)}–${formatTrendValue(point.max, series.unit)}`;
  }
  return '—';
}

function hasBand(series: TrendSeries): boolean {
  return series.points.some((p) => isNum(p.min) && isNum(p.max));
}

interface Scale {
  min: number;
  max: number;
  y: (v: number) => number;
}

/**
 * Amplitude mínima do eixo por unidade: sem ela, 70,0 → 70,3 kg ocuparia a
 * altura toda e uma oscilação normal de água pareceria uma grande mudança.
 */
const MIN_SPAN: Readonly<Record<string, number>> = { kg: 2 };

function hasValues(series: TrendSeries): boolean {
  return series.points.some((p) => isNum(p.value) || (isNum(p.min) && isNum(p.max)));
}

/** Uma escala por unidade (kcal e kg não dividem o mesmo eixo). */
function scaleFor(series: readonly TrendSeries[], unit: string): Scale {
  const values = series.flatMap((s) => s.points.flatMap((p) => [p.value, p.min, p.max].filter(isNum)));
  let min = values.length > 0 ? Math.min(...values) : 0;
  let max = values.length > 0 ? Math.max(...values) : 1;
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  } else {
    const pad = (max - min) * 0.08;
    min -= pad;
    max += pad;
  }
  const minSpan = MIN_SPAN[unit] ?? 0;
  if (max - min < minSpan) {
    const center = (min + max) / 2;
    min = center - minSpan / 2;
    max = center + minSpan / 2;
  }
  return {
    min,
    max,
    y: (v) => PAD.top + PLOT_H - ((v - min) / (max - min)) * PLOT_H,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function linePath(points: readonly TrendPoint[], x: (i: number) => number, y: (v: number) => number): string {
  let d = '';
  let open = false;
  points.forEach((p, i) => {
    if (isNum(p.value)) {
      d += `${open ? 'L' : 'M'}${round1(x(i))},${round1(y(p.value))} `;
      open = true;
    } else {
      open = false;
    }
  });
  return d.trim();
}

/** Polígonos min–max por trecho contínuo; ponto isolado vira um retângulo estreito. */
function bandShapes(points: readonly TrendPoint[], x: (i: number) => number, y: (v: number) => number): string[] {
  const runs: number[][] = [];
  let run: number[] = [];
  points.forEach((p, i) => {
    if (isNum(p.min) && isNum(p.max)) run.push(i);
    else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  });
  if (run.length > 0) runs.push(run);

  return runs.map((idx) => {
    const top = idx.map((i) => [x(i), y(points[i]?.max ?? 0)] as const);
    const bottom = idx.map((i) => [x(i), y(points[i]?.min ?? 0)] as const).reverse();
    if (idx.length === 1) {
      const [[cx, ty]] = top as [readonly [number, number]];
      const [[, by]] = bottom as [readonly [number, number]];
      return `M${round1(cx - 3)},${round1(ty)} L${round1(cx + 3)},${round1(ty)} L${round1(cx + 3)},${round1(by)} L${round1(cx - 3)},${round1(by)} Z`;
    }
    return `M${[...top, ...bottom].map(([px, py]) => `${round1(px)},${round1(py)}`).join(' L')} Z`;
  });
}

function Marker({ kind, cx, cy, color }: { kind: 'circle' | 'square'; cx: number; cy: number; color: string }) {
  return kind === 'circle' ? (
    <circle cx={round1(cx)} cy={round1(cy)} r={3} style={{ fill: color }} />
  ) : (
    <rect x={round1(cx - 3)} y={round1(cy - 3)} width={6} height={6} style={{ fill: color }} />
  );
}

export function TrendChart({ title, series }: TrendChartProps) {
  const labels = series[0]?.points.map((p) => p.label) ?? [];
  const n = labels.length;
  const x = (i: number): number => PAD.left + (n <= 1 ? PLOT_W / 2 : (i / (n - 1)) * PLOT_W);

  const units = [...new Set(series.map((s) => s.unit))];
  const scales = new Map(units.map((u) => [u, scaleFor(series.filter((s) => s.unit === u), u)]));
  const leftUnit = units[0];
  const rightUnit = units[1];
  const leftScale = leftUnit !== undefined ? scales.get(leftUnit) : undefined;
  const rightScale = rightUnit !== undefined ? scales.get(rightUnit) : undefined;

  const step = n <= 7 ? 1 : Math.ceil(n / 6);
  const tickIdx = labels.map((_, i) => i).filter((i) => (n - 1 - i) % step === 0);
  const yTicks = [0, 0.5, 1].map((f) => PAD.top + PLOT_H * f);
  const empty = !series.some(hasValues);

  return (
    <figure class="trend" aria-label={title}>
      <svg
        class="trend__svg"
        role="img"
        aria-label={`${title}. Os mesmos valores estão na tabela a seguir.`}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <g aria-hidden="true">
          {yTicks.map((ty) => (
            <line
              key={ty}
              x1={PAD.left}
              x2={PAD.left + PLOT_W}
              y1={ty}
              y2={ty}
              style={{ stroke: 'var(--cor-borda)', strokeWidth: 1 }}
            />
          ))}
          {leftScale && leftUnit !== undefined && (
            <g style={{ fill: 'var(--cor-texto-suave)', fontSize: '10px' }}>
              <text x={PAD.left - 4} y={PAD.top + 4} text-anchor="end">
                {formatTrendValue(leftScale.max, leftUnit)}
              </text>
              <text x={PAD.left - 4} y={PAD.top + PLOT_H} text-anchor="end">
                {formatTrendValue(leftScale.min, leftUnit)}
              </text>
              <text x={PAD.left - 4} y={PAD.top + PLOT_H / 2 + 4} text-anchor="end">
                {leftUnit}
              </text>
            </g>
          )}
          {rightScale && rightUnit !== undefined && (
            <g style={{ fill: 'var(--cor-texto-suave)', fontSize: '10px' }}>
              <text x={PAD.left + PLOT_W + 4} y={PAD.top + 4}>
                {formatTrendValue(rightScale.max, rightUnit)}
              </text>
              <text x={PAD.left + PLOT_W + 4} y={PAD.top + PLOT_H}>
                {formatTrendValue(rightScale.min, rightUnit)}
              </text>
              <text x={PAD.left + PLOT_W + 4} y={PAD.top + PLOT_H / 2 + 4}>
                {rightUnit}
              </text>
            </g>
          )}
          <g style={{ fill: 'var(--cor-texto-suave)', fontSize: '10px' }}>
            {tickIdx.map((i) => (
              <text key={i} x={round1(x(i))} y={HEIGHT - 8} text-anchor="middle">
                {labels[i] ?? ''}
              </text>
            ))}
          </g>
        </g>

        {series.map((s, si) => {
          const scale = scales.get(s.unit);
          if (!scale) return null;
          const stroke = STROKES[si % STROKES.length] ?? STROKES[0];
          if (!stroke) return null;
          const d = linePath(s.points, x, scale.y);
          return (
            <g key={s.id} aria-hidden="true">
              {hasBand(s) && (
                <g data-band={s.id}>
                  {bandShapes(s.points, x, scale.y).map((shape, k) => (
                    <path
                      key={k}
                      d={shape}
                      style={{
                        fill: BAND_FILL,
                        fillOpacity: 0.25,
                        stroke: BAND_FILL,
                        strokeWidth: 1,
                      }}
                    />
                  ))}
                </g>
              )}
              <g data-series={s.id}>
                {d !== '' && (
                  <path
                    d={d}
                    style={{
                      fill: 'none',
                      stroke: stroke.color,
                      strokeWidth: 2,
                      ...(stroke.dash ? { strokeDasharray: stroke.dash } : {}),
                    }}
                  />
                )}
                {s.points.map((p, i) =>
                  isNum(p.value) ? (
                    <Marker key={i} kind={stroke.marker} cx={x(i)} cy={scale.y(p.value)} color={stroke.color} />
                  ) : null,
                )}
              </g>
            </g>
          );
        })}
      </svg>
      {empty && <p class="muted">Sem dados no período.</p>}

      <ul class="trend__legend">
        {series.map((s, si) => {
          const stroke = STROKES[si % STROKES.length] ?? STROKES[0];
          const band = hasBand(s);
          return (
            <li key={s.id}>
              <svg class="trend__swatch" width="28" height="12" viewBox="0 0 28 12" aria-hidden="true">
                {band ? (
                  <rect
                    x="1"
                    y="1"
                    width="26"
                    height="10"
                    style={{
                      fill: BAND_FILL,
                      fillOpacity: 0.25,
                      stroke: BAND_FILL,
                    }}
                  />
                ) : (
                  stroke && (
                    <>
                      <line
                        x1="1"
                        x2="27"
                        y1="6"
                        y2="6"
                        style={{
                          stroke: stroke.color,
                          strokeWidth: 2,
                          ...(stroke.dash ? { strokeDasharray: stroke.dash } : {}),
                        }}
                      />
                      <Marker kind={stroke.marker} cx={14} cy={6} color={stroke.color} />
                    </>
                  )
                )}
              </svg>
              {s.name} ({s.unit}){band ? ', faixa' : ''}
            </li>
          );
        })}
      </ul>

      {/* Rolável na horizontal em telas estreitas: foco por teclado e nome para leitor de tela. */}
      <div class="trend__table-wrap" role="group" tabIndex={0} aria-label={`Tabela: ${title} (rolável)`}>
        <table class="trend__table">
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Dia</th>
              {series.map((s) => (
                <th key={s.id} scope="col">
                  {s.name} ({s.unit})
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, i) => (
              <tr key={`${label}-${i}`}>
                <th scope="row">{label}</th>
                {series.map((s) => (
                  // O espaço inicial separa as células no textContent da linha ("16/12 1.800 70"),
                  // que é o que leitores de tela no modo de leitura linear e os testes leem; não aparece na tela.
                  <td key={s.id}> {cellText(s.points[i], s)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
