import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { percentile } from '../src/server/evals/grade';
import {
  EvalResultsFile,
  EvalRunRecord,
  type Category,
  type RecordedEvalCaseResult,
} from '../src/server/evals/schemas';

// T085, until the Store exists: `npm run eval -- --record` appends the finished run to the
// committed results file the deployed Evals page reads (src/server/evals/runs.ts).

export const EVAL_RESULTS_FILE = join(process.cwd(), 'evals', 'results', 'runs.json');

/** Facts about the run itself (id, times, model, commit), filled in by run.ts. */
export interface RunMeta {
  runId: string;
  startedAt: string;
  finishedAt: string;
  model: string;
  gitSha: string;
}

/**
 * Copies only the committed fields. Callers hold the answer and the grader's reasons too, and
 * neither may reach git or the site bundle (see RecordedEvalCaseResult).
 */
function toRecordedCase(r: RecordedEvalCaseResult): RecordedEvalCaseResult {
  return { caseId: r.caseId, category: r.category, passed: r.passed, costUsd: r.costUsd, latencyMs: r.latencyMs };
}

/** One run as committed to evals/results/runs.json. Throws if the result would not validate. */
export function buildRunRecord(meta: RunMeta, results: readonly RecordedEvalCaseResult[]): EvalRunRecord {
  const cases = results.map(toRecordedCase);
  const passed = cases.filter((c) => c.passed).length;
  const byCategory = new Map<Category, { passed: number; total: number }>();
  for (const c of cases) {
    const counts = byCategory.get(c.category) ?? { passed: 0, total: 0 };
    counts.total += 1;
    if (c.passed) counts.passed += 1;
    byCategory.set(c.category, counts);
  }
  const latencies = cases.map((c) => c.latencyMs);
  const totalCost = cases.reduce((sum, c) => sum + c.costUsd, 0);

  return EvalRunRecord.parse({
    summary: {
      ...meta,
      caseCount: cases.length,
      passed,
      passRate: passed / cases.length,
      passRateByCategory: Object.fromEntries(
        [...byCategory].map(([category, counts]) => [category, counts.passed / counts.total]),
      ),
      avgCostUsd: totalCost / cases.length,
      latencyMs: { total: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) } },
    },
    cases,
  });
}

/** The recorded runs; throws if the file is missing or invalid. */
export function readResultsFile(file: string): EvalRunRecord[] {
  return EvalResultsFile.parse(JSON.parse(readFileSync(file, 'utf8'))).runs;
}

/** Appends one run. Validates before writing, so a bad file or a repeated run id changes nothing. */
export function appendRunRecord(file: string, record: EvalRunRecord): void {
  const runs = readResultsFile(file);
  if (runs.some((r) => r.summary.runId === record.summary.runId)) {
    throw new Error(`Run ${record.summary.runId} is already in ${file}`);
  }
  const next = EvalResultsFile.parse({ runs: [...runs, record] });
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}
