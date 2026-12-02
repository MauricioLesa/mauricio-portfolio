import { FAKE_MODEL_ID } from '../assistant/fakeModelId';
import type { Category, EvalRunRecord } from './schemas';
import { getEvalSuite } from './suite';

// T097: deterministic sample runs for fake mode with SEED_EVALS=1, so the Evals page and its e2e
// test have data without a paid model. There is no in-memory store yet (T015-T018), so instead of a
// script that writes into one, runs.ts reads these directly. The model is "fake" and the page says
// these are sample runs: they are never real results.

/** Sample runs pretend to take this long; only finishedAt uses it. */
const SAMPLE_RUN_DURATION_MS = 4 * 60 * 1000;

interface SeedInput {
  runId: string;
  startedAt: string;
  /** Failed cases per category; every other case in the current eval set passed. */
  failed: Partial<Record<Category, number>>;
  avgCostUsd: number;
  p50: number;
  p95: number;
}

function seededRun({ runId, startedAt, failed, avgCostUsd, p50, p95 }: SeedInput): EvalRunRecord {
  // Case counts follow the real eval set, so the sample runs stay consistent when cases are added.
  const suite = getEvalSuite();
  const categories = [...new Set(suite.map((c) => c.category))];
  const inCategory = (category: Category) => suite.filter((c) => c.category === category).length;
  const passedIn = (category: Category) => inCategory(category) - (failed[category] ?? 0);
  const passed = categories.reduce((sum, c) => sum + passedIn(c), 0);
  return {
    summary: {
      runId,
      startedAt,
      finishedAt: new Date(Date.parse(startedAt) + SAMPLE_RUN_DURATION_MS).toISOString(),
      model: FAKE_MODEL_ID,
      gitSha: '0000000',
      caseCount: suite.length,
      passed,
      passRate: passed / suite.length,
      passRateByCategory: Object.fromEntries(categories.map((c) => [c, passedIn(c) / inCategory(c)])),
      avgCostUsd,
      latencyMs: { total: { p50, p95 } },
    },
    cases: [],
  };
}

/** Oldest first, as they would have been recorded. */
export const SEEDED_EVAL_RUNS: readonly EvalRunRecord[] = [
  seededRun({ runId: 'seed-1', startedAt: '2026-11-10T15:00:00.000Z', failed: { 'on-topic': 3 }, avgCostUsd: 0.0031, p50: 2400, p95: 4100 }),
  seededRun({ runId: 'seed-2', startedAt: '2026-11-17T15:00:00.000Z', failed: { 'on-topic': 1 }, avgCostUsd: 0.0027, p50: 2100, p95: 3600 }),
  seededRun({ runId: 'seed-3', startedAt: '2026-11-24T15:00:00.000Z', failed: {}, avgCostUsd: 0.0024, p50: 1900, p95: 3200 }),
];
