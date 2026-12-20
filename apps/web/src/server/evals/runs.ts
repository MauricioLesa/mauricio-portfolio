import 'server-only';
import recorded from '../../../evals/results/runs.json';
import { getConfig, type Config } from '../config';
import { EvalResultsFile, type EvalRunRecord, type EvalRunSummary } from './schemas';
import { SEEDED_EVAL_RUNS } from './seed';

// T098: the eval runs the Evals page shows. The contract reads them from DynamoDB (PK "EVALRUN",
// SK "<startedAt>#<runId>"), but the Store and the runner's persistence aren't built yet
// (T015-T018, T085). Until then the owner records a real run with `npm run eval -- --record`,
// which appends it to evals/results/runs.json (never with the assistant's answers or the grader's
// reasons, see RecordedEvalCaseResult), and the deployed site (AWS_MODE=real) shows that file.
// Fake mode never shows it, so local runs and e2e tests are deterministic: no runs, or the sample
// runs with SEED_EVALS=1.

export type EvalRunSource = 'recorded' | 'seeded' | 'none';

export function evalRunSource(config: Config = getConfig()): EvalRunSource {
  if (config.AWS_MODE === 'real') return 'recorded';
  return config.SEED_EVALS === '1' ? 'seeded' : 'none';
}

export interface EvalRuns {
  /** Newest first; [] when there are none (the page's empty state). */
  getEvalRuns(limit?: number): Promise<EvalRunSummary[]>;
  /** One run with its case results, or null. */
  getEvalRun(runId: string): Promise<EvalRunRecord | null>;
}

/** Newest first, the order of a descending Query on `<startedAt>#<runId>`. */
function newestFirst(a: EvalRunRecord, b: EvalRunRecord): number {
  const byTime = Date.parse(b.summary.startedAt) - Date.parse(a.summary.startedAt);
  return byTime !== 0 ? byTime : b.summary.runId.localeCompare(a.summary.runId);
}

export function createEvalRuns(records: readonly EvalRunRecord[]): EvalRuns {
  const sorted = [...records].sort(newestFirst);
  return {
    async getEvalRuns(limit = 50) {
      return sorted.slice(0, limit).map((r) => r.summary);
    },
    async getEvalRun(runId) {
      return sorted.find((r) => r.summary.runId === runId) ?? null;
    },
  };
}

function recordsFrom(source: EvalRunSource): readonly EvalRunRecord[] {
  if (source === 'recorded') return EvalResultsFile.parse(recorded).runs;
  return source === 'seeded' ? SEEDED_EVAL_RUNS : [];
}

export function getEvalRuns(limit?: number): Promise<EvalRunSummary[]> {
  return createEvalRuns(recordsFrom(evalRunSource())).getEvalRuns(limit);
}

/**
 * Part of the contract (contracts/server-modules.md) for a per-run detail view. The page doesn't
 * show per-case results yet, so only the unit tests call it today.
 */
export function getEvalRun(runId: string): Promise<EvalRunRecord | null> {
  return createEvalRuns(recordsFrom(evalRunSource())).getEvalRun(runId);
}
