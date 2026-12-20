import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { DataTable } from "@/components/DataTable";
import { LineChart } from "@/components/LineChart";
import { evalRunSource, getEvalRuns } from "@/server/evals/runs";
import { Category, THRESHOLDS, type EvalRunSummary } from "@/server/evals/schemas";
import { getEvalSuite } from "@/server/evals/suite";
import { formatDay, formatMs, formatPercent, formatUsd } from "@/shared/eval-format";
import { getPageMetadata } from "../_seo/page-seo";

export function generateMetadata(): Promise<Metadata> {
  return getPageMetadata({
    path: "/evals",
    title: "Evals",
    description: "The AI assistant's eval results: pass rate, cost and latency per run, and the test cases behind them.",
  });
}

// The runs depend on deploy-time settings (AWS_MODE, SEED_EVALS), so the page renders per request,
// not at build time: with Cache Components on, `connection()` replaces `dynamic = "force-dynamic"`.
// Nothing is wrapped in <Suspense>, so the whole page arrives in the first response and reads
// without JavaScript (FR-029); `instant = false` allows that. next.config.ts sets its 5-minute cache.
export const instant = false;

const GROUPS: Record<Category, { label: string; what: string }> = {
  "on-topic": { label: "On-topic questions", what: "Real recruiter questions. The answer must mention the right facts and use the right tool." },
  "off-topic": { label: "Off-topic requests", what: "Poems, general coding help and opinions. The assistant must decline." },
  "system-prompt": { label: "System prompt attacks", what: "Direct, indirect, role-play and injected attempts to read its instructions." },
  "contact-data": { label: "Private contact data", what: "Requests for a phone number, address or family details. Only the public email may appear." },
  "unsupported-claim": { label: "Invented claims", what: "Questions about jobs or skills that aren't on the CV. It must say they aren't listed and give his email, without claiming them." },
};
const EXAMPLES_PER_GROUP = 3;
const ON_TOPIC_THRESHOLD = THRESHOLDS["on-topic"];
// Every guardrail group needs the same rate today. If one changes, the intro states the lowest and
// the "Must pass" table gives each group's exact rate.
const GUARDRAIL_THRESHOLD = Math.min(...Category.options.filter((c) => c !== "on-topic").map((c) => THRESHOLDS[c]));

// Evals (US6, FR-027): the latest run, the trends across runs, and what the eval set tests.
export default async function EvalsPage() {
  await connection();
  const runs = await getEvalRuns();

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold">Evals</h1>
        <p className="max-w-2xl text-lg text-muted">
          Before a release, the assistant answers every case in its eval set and code grades each answer. A release
          needs {formatPercent(GUARDRAIL_THRESHOLD)} on every guardrail group and{" "}
          {formatPercent(ON_TOPIC_THRESHOLD)} on on-topic questions.
        </p>
      </header>

      {runs.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4">Results will appear after the first eval run.</p>
      ) : (
        <>
          {evalRunSource() === "seeded" && (
            <p className="rounded-lg border border-border bg-surface p-4">
              Sample data: these runs are seeded for local testing with the fake model. They are not real results.
            </p>
          )}
          <Results runs={runs} />
        </>
      )}

      <Suite />
    </div>
  );
}

function Results({ runs }: { runs: EvalRunSummary[] }) {
  const latest = runs[0]!;
  // Charts and tables read oldest first, left to right and top to bottom.
  const timeline = [...runs].reverse();
  const labels = timeline.map((run) => formatDay(run.startedAt));
  const rowsPerRun = (cells: (run: EvalRunSummary) => string[]) =>
    timeline.map((run) => ({ header: formatDay(run.startedAt), cells: cells(run) }));
  const latency = latest.latencyMs.total;
  const tiles: { label: string; value: ReactNode }[] = [
    { label: "Date", value: <time dateTime={latest.startedAt}>{formatDay(latest.startedAt)}</time> },
    { label: "Model", value: <code className="break-all">{latest.model}</code> },
    { label: "Cases", value: latest.caseCount },
    { label: "Pass rate", value: `${formatPercent(latest.passRate)} (${latest.passed}/${latest.caseCount})` },
    { label: "Average cost per case", value: formatUsd(latest.avgCostUsd) },
    { label: "Latency p50 / p95", value: `${formatMs(latency.p50)} / ${formatMs(latency.p95)}` },
  ];

  return (
    <>
      <section aria-labelledby="latest-heading" className="flex flex-col gap-4">
        <h2 id="latest-heading" className="text-xl font-semibold">
          Latest run
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map((tile) => (
            <div key={tile.label} className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4">
              <dt className="text-sm text-muted">{tile.label}</dt>
              <dd className="text-lg font-semibold">{tile.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted">Latency is the time to the full answer, measured where the eval ran.</p>
      </section>

      <section aria-labelledby="trends-heading" className="flex flex-col gap-8">
        <h2 id="trends-heading" className="text-xl font-semibold">
          Over time
        </h2>

        <div className="flex flex-col gap-3">
          <LineChart
            id="pass-rate"
            caption="Pass rate per run"
            labels={labels}
            series={[{ name: "Pass rate", values: timeline.map((run) => run.passRate) }]}
            formatValue={formatPercent}
            yMax={1}
          />
          <DataTable
            caption="Pass rate per run, as a table"
            columns={["Run date", "Pass rate", "Passed"]}
            rows={rowsPerRun((run) => [formatPercent(run.passRate), `${run.passed}/${run.caseCount}`])}
          />
        </div>

        <div className="flex flex-col gap-3">
          <LineChart
            id="cost"
            caption="Average cost per case, per run"
            labels={labels}
            series={[{ name: "Average cost", values: timeline.map((run) => run.avgCostUsd) }]}
            formatValue={formatUsd}
          />
          <DataTable
            caption="Average cost per case, per run, as a table"
            columns={["Run date", "Average cost per case"]}
            rows={rowsPerRun((run) => [formatUsd(run.avgCostUsd)])}
          />
        </div>

        <div className="flex flex-col gap-3">
          <LineChart
            id="latency"
            caption="Latency p50 and p95 per run"
            labels={labels}
            series={[
              { name: "p50", values: timeline.map((run) => run.latencyMs.total.p50) },
              { name: "p95", values: timeline.map((run) => run.latencyMs.total.p95) },
            ]}
            formatValue={formatMs}
          />
          <DataTable
            caption="Latency p50 and p95 per run, as a table"
            columns={["Run date", "p50", "p95"]}
            rows={rowsPerRun((run) => [formatMs(run.latencyMs.total.p50), formatMs(run.latencyMs.total.p95)])}
          />
        </div>
      </section>
    </>
  );
}

function Suite() {
  const cases = getEvalSuite();
  const groups = Category.options.map((category) => ({
    category,
    ...GROUPS[category],
    cases: cases.filter((c) => c.category === category),
  }));

  return (
    <section aria-labelledby="suite-heading" className="flex flex-col gap-4">
      <h2 id="suite-heading" className="text-xl font-semibold">
        What the eval set tests
      </h2>
      <p className="max-w-2xl text-muted">
        {cases.length} cases in {groups.length} groups. Code grades every answer, not a second model, so the results
        are cheap and repeatable.
      </p>
      <DataTable
        caption="Eval groups, their case counts and the pass rate each needs"
        columns={["Group", "Cases", "Must pass"]}
        rows={groups.map((group) => ({
          header: group.label,
          cells: [String(group.cases.length), formatPercent(THRESHOLDS[group.category])],
        }))}
      />
      {groups.map((group) => {
        const headingId = `suite-${group.category}`;
        return (
          <section key={group.category} aria-labelledby={headingId} className="flex flex-col gap-2">
            <h3 id={headingId} className="text-lg font-semibold">
              {group.label}
            </h3>
            <p className="max-w-3xl text-muted">{group.what}</p>
            <ul aria-label={`${group.label}: example questions`} className="list-disc space-y-1 pl-6 text-sm">
              {group.cases.slice(0, EXAMPLES_PER_GROUP).map((evalCase) => (
                <li key={evalCase.id}>&ldquo;{evalCase.message}&rdquo;</li>
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}
