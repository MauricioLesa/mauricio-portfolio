export interface LineSeries {
  name: string;
  values: number[];
}

const WIDTH = 600;
const HEIGHT = 220;
// The right padding leaves room for half of the last date label, which is centred on its point.
const PAD = { top: 16, right: 44, bottom: 32, left: 64 };
const FONT_SIZE = 12;
/** Gap between the y axis and its value labels. */
const Y_LABEL_GAP = 8;
/** Moves a label down by about a third of its height, so it is vertically centred on its line. */
const TEXT_CENTRE_OFFSET = 4;
/** Distance from the bottom edge to the date labels' baseline. */
const X_LABEL_BOTTOM = 10;
/** Up to this many date labels fit; beyond that only the first and last, the table has the rest. */
const MAX_DATE_LABELS = 6;
// The second series is dashed, so the lines differ by more than colour; the caption names each.
const STYLES = [
  { stroke: 'var(--accent)', dash: undefined, legend: 'solid line' },
  { stroke: 'var(--foreground)', dash: '6 4', legend: 'dashed line' },
];

/**
 * A server-rendered SVG line chart (T099), no chart library. The SVG is one image named by the
 * caption; screen readers get the numbers from the DataTable that goes with it.
 */
export function LineChart({
  id,
  caption,
  labels,
  series,
  formatValue,
  yMax,
}: {
  id: string;
  caption: string;
  /** One x-axis label per point, oldest first. */
  labels: string[];
  series: LineSeries[];
  formatValue: (value: number) => string;
  /** Top of the y axis; defaults to the largest value. */
  yMax?: number;
}) {
  const captionId = `${id}-caption`;
  const largest = yMax ?? Math.max(...series.flatMap((s) => s.values));
  // All-zero data would divide by zero; any positive top draws it on the x axis.
  const axisTop = largest > 0 ? largest : 1;
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  // A single run sits in the middle rather than on the y axis.
  const x = (i: number) => PAD.left + (labels.length > 1 ? (i / (labels.length - 1)) * plotWidth : plotWidth / 2);
  const y = (value: number) => PAD.top + plotHeight - (value / axisTop) * plotHeight;
  const bottom = PAD.top + plotHeight;
  const showLabel = (i: number) => labels.length <= MAX_DATE_LABELS || i === 0 || i === labels.length - 1;
  const styleOf = (seriesIndex: number) => STYLES[seriesIndex % STYLES.length]!;

  return (
    <figure className="flex flex-col gap-2">
      <svg
        role="img"
        aria-labelledby={captionId}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full max-w-2xl text-muted"
      >
        <line x1={PAD.left} y1={bottom} x2={WIDTH - PAD.right} y2={bottom} stroke="var(--border)" />
        <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={bottom} stroke="var(--border)" />
        <line x1={PAD.left} y1={PAD.top} x2={WIDTH - PAD.right} y2={PAD.top} stroke="var(--border)" strokeDasharray="2 4" />
        <text x={PAD.left - Y_LABEL_GAP} y={PAD.top + TEXT_CENTRE_OFFSET} textAnchor="end" fontSize={FONT_SIZE} fill="currentColor">
          {formatValue(axisTop)}
        </text>
        <text x={PAD.left - Y_LABEL_GAP} y={bottom + TEXT_CENTRE_OFFSET} textAnchor="end" fontSize={FONT_SIZE} fill="currentColor">
          {formatValue(0)}
        </text>
        {labels.map(
          (label, i) =>
            showLabel(i) && (
              <text key={`${label}-${i}`} x={x(i)} y={HEIGHT - X_LABEL_BOTTOM} textAnchor="middle" fontSize={FONT_SIZE} fill="currentColor">
                {label}
              </text>
            ),
        )}
        {series.map((s, si) => {
          const style = styleOf(si);
          const points = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
          return (
            <g key={s.name}>
              <polyline points={points} fill="none" stroke={style.stroke} strokeWidth="2" strokeDasharray={style.dash} />
              {s.values.map((v, i) => (
                <circle key={i} cx={x(i)} cy={y(v)} r="3.5" fill={style.stroke} />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption id={captionId} className="text-sm text-muted">
        {caption}
        {series.length > 1 && (
          <span className="ml-2">({series.map((s, si) => `${s.name}: ${styleOf(si).legend}`).join(', ')})</span>
        )}
      </figcaption>
    </figure>
  );
}
