// T093: the shipped architecture (infra/lib/portfolio-stack.ts) as a hand-drawn inline SVG. The
// model is the Anthropic API rather than plan.md's Bedrock, because that is what shipped. Lines and
// text use currentColor and the theme tokens, so contrast holds in light and dark mode.
// A narrow viewBox keeps the labels readable when it scales down to a phone's width.

/**
 * Mirrors the defaults of MonthlyBudget in infra/lib/budget.ts. The app can't import infra code,
 * so keep the two in step by hand.
 */
const BUDGET = { limitUsd: 10, alertAtUsd: [5, 8] } as const;
const BUDGET_ALERTS = BUDGET.alertAtUsd.map((usd) => `$${usd}`).join(' and ');

const BOX_HEIGHT = 52;
const BOX_RADIUS = 6;
/** Text baselines, measured from a box's top edge: a 14px label over a 12px detail line. */
const LABEL_BASELINE = 22;
const DETAIL_BASELINE = 40;
/** Where an arrow may leave a box's bottom edge: at least this far from its corners. */
const ARROW_INSET = 40;

type Box = { x: number; y: number; width: number; label: string; detail: string };

const BOXES = {
  visitor: { x: 90, y: 8, width: 140, label: 'Visitor', detail: 'browser' },
  cloudFront: { x: 90, y: 108, width: 140, label: 'CloudFront', detail: 'CDN, HTTPS' },
  s3: { x: 16, y: 198, width: 128, label: 'S3 bucket', detail: 'static files' },
  lambda: { x: 164, y: 198, width: 128, label: 'Lambda', detail: 'Next.js pages, API' },
  anthropic: { x: 316, y: 198, width: 120, label: 'Anthropic API', detail: 'Claude model' },
  dynamoDb: { x: 16, y: 288, width: 128, label: 'DynamoDB', detail: 'limits, spend' },
  ssm: { x: 164, y: 288, width: 128, label: 'SSM', detail: 'model API key' },
  budgets: {
    x: 16,
    y: 362,
    width: 276,
    label: 'AWS Budgets',
    detail: `emails me at ${BUDGET_ALERTS} of $${BUDGET.limitUsd}/month`,
  },
} as const satisfies Record<string, Box>;

type BoxId = keyof typeof BOXES;

const ARROWS: readonly { from: BoxId; to: BoxId }[] = [
  { from: 'visitor', to: 'cloudFront' },
  { from: 'cloudFront', to: 's3' },
  { from: 'cloudFront', to: 'lambda' },
  { from: 'lambda', to: 'anthropic' },
  { from: 'lambda', to: 'dynamoDb' },
  { from: 'lambda', to: 'ssm' },
];

/**
 * A box beside its source (same row) is reached from the side, at mid-height. A box below it is
 * reached at the top centre, from the point of the source's bottom edge closest to that centre.
 */
function arrowEndpoints(from: Box, to: Box) {
  if (from.y === to.y) {
    const y = from.y + BOX_HEIGHT / 2;
    return { x1: from.x + from.width, y1: y, x2: to.x, y2: y };
  }
  const x2 = to.x + to.width / 2;
  const x1 = Math.min(Math.max(x2, from.x + ARROW_INSET), from.x + from.width - ARROW_INSET);
  return { x1, y1: from.y + BOX_HEIGHT, x2, y2: to.y };
}

// One diagram per page, so fixed ids are unique.
const TITLE_ID = 'architecture-diagram-title';
const DESC_ID = 'architecture-diagram-desc';
const ARROWHEAD_ID = 'architecture-diagram-arrowhead';

export function ArchitectureDiagram() {
  return (
    <svg
      role="img"
      aria-labelledby={TITLE_ID}
      aria-describedby={DESC_ID}
      viewBox="0 0 440 422"
      className="h-auto w-full max-w-2xl text-foreground"
    >
      <title id={TITLE_ID}>Architecture of this site on AWS</title>
      <desc id={DESC_ID}>
        {`Visitors reach CloudFront over HTTPS. CloudFront serves static files from a private S3 bucket and sends
        page and API requests to one Lambda function running Next.js, signing both with Origin Access Control. The
        Lambda reads the model API key and the visitor-hash secret from SSM Parameter Store, keeps rate limits and
        spend counters in DynamoDB, and calls the Anthropic API, outside AWS, for the assistant. AWS Budgets
        emails me when the month's spend passes ${BUDGET_ALERTS} of a $${BUDGET.limitUsd} budget.`}
      </desc>
      <defs>
        <marker id={ARROWHEAD_ID} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
        </marker>
      </defs>

      {/* The AWS account boundary; the Anthropic API sits to its right. */}
      <rect x="4" y="80" width="300" height="338" rx="10" fill="none" stroke="var(--muted)" strokeDasharray="6 4" />
      <text x="14" y="98" fontSize="12" fill="var(--muted)">
        AWS
      </text>
      <text x="376" y="190" fontSize="12" textAnchor="middle" fill="var(--muted)">
        outside AWS
      </text>

      {ARROWS.map(({ from, to }) => (
        <line
          key={`${from}-${to}`}
          {...arrowEndpoints(BOXES[from], BOXES[to])}
          stroke="currentColor"
          strokeWidth="1.5"
          markerEnd={`url(#${ARROWHEAD_ID})`}
        />
      ))}

      {Object.entries(BOXES).map(([id, box]) => {
        const centerX = box.x + box.width / 2;
        return (
          <g key={id}>
            <rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={BOX_HEIGHT}
              rx={BOX_RADIUS}
              fill="var(--surface)"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <text
              x={centerX}
              y={box.y + LABEL_BASELINE}
              fontSize="14"
              fontWeight="600"
              textAnchor="middle"
              fill="currentColor"
            >
              {box.label}
            </text>
            <text x={centerX} y={box.y + DETAIL_BASELINE} fontSize="12" textAnchor="middle" fill="var(--muted)">
              {box.detail}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
