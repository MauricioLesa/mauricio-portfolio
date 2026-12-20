import { describe, expect, it } from 'vitest';
import recorded from '../../../../evals/results/runs.json';
import { parseConfig } from '@/server/config';
import { createEvalRuns, evalRunSource, getEvalRuns } from '@/server/evals/runs';
import { EvalResultsFile, EvalRunRecord, type EvalRunSummary } from '@/server/evals/schemas';
import { SEEDED_EVAL_RUNS } from '@/server/evals/seed';

// T096: getEvalRuns() newest first and [] when there are none; getEvalRun(id) or null.

function record(runId: string, startedAt: string): EvalRunRecord {
  const summary: EvalRunSummary = {
    runId,
    startedAt,
    finishedAt: startedAt,
    model: 'claude-test',
    gitSha: 'abc1234',
    caseCount: 2,
    passed: 1,
    passRate: 0.5,
    passRateByCategory: { 'on-topic': 0.5 },
    avgCostUsd: 0.002,
    latencyMs: { total: { p50: 1000, p95: 2000 } },
  };
  const cases = [
    { caseId: 'a', category: 'on-topic' as const, passed: true, costUsd: 0.002, latencyMs: 900 },
    { caseId: 'b', category: 'on-topic' as const, passed: false, costUsd: 0.002, latencyMs: 2100 },
  ];
  return EvalRunRecord.parse({ summary, cases });
}

const older = record('r1', '2026-11-01T10:00:00.000Z');
const newer = record('r2', '2026-11-08T10:00:00.000Z');
// Same instant as `newer` written with an offset: ordering compares times, not strings.
const newest = record('r3', '2026-11-08T07:00:01.000-03:00');

describe('getEvalRuns', () => {
  it('returns the runs newest first, whatever order they were recorded in', async () => {
    const runs = await createEvalRuns([older, newest, newer]).getEvalRuns();
    expect(runs.map((r) => r.runId)).toEqual(['r3', 'r2', 'r1']);
  });

  it('returns at most `limit` runs, the newest ones', async () => {
    const runs = await createEvalRuns([older, newer, newest]).getEvalRuns(2);
    expect(runs.map((r) => r.runId)).toEqual(['r3', 'r2']);
  });

  it('returns [] when there are no runs', async () => {
    expect(await createEvalRuns([]).getEvalRuns()).toEqual([]);
  });

  it('shows nothing in fake mode unless SEED_EVALS=1 (the unit tests run in fake mode)', async () => {
    expect(await getEvalRuns()).toEqual([]);
  });
});

describe('getEvalRun', () => {
  it('returns the summary and its cases', async () => {
    const run = await createEvalRuns([older, newer]).getEvalRun('r2');
    expect(run?.summary).toEqual(newer.summary);
    expect(run?.cases.map((c) => c.caseId)).toEqual(['a', 'b']);
  });

  it('returns null for an unknown run', async () => {
    expect(await createEvalRuns([older]).getEvalRun('nope')).toBeNull();
  });
});

describe('evalRunSource', () => {
  it('reads the recorded runs only on the deployed site (AWS_MODE=real)', () => {
    expect(evalRunSource(parseConfig({ AWS_MODE: 'real' }))).toBe('recorded');
    expect(evalRunSource(parseConfig({ AWS_MODE: 'real', SEED_EVALS: '1' }))).toBe('recorded');
  });

  it('uses the sample runs in fake mode with SEED_EVALS=1, and none otherwise', () => {
    expect(evalRunSource(parseConfig({ AWS_MODE: 'fake', SEED_EVALS: '1' }))).toBe('seeded');
    expect(evalRunSource(parseConfig({ AWS_MODE: 'fake' }))).toBe('none');
  });
});

describe('recorded and seeded runs', () => {
  it('evals/results/runs.json is valid and has unique run ids', () => {
    const { runs } = EvalResultsFile.parse(recorded);
    const ids = runs.map((r) => r.summary.runId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the seeded runs are valid, at least 2, from the fake model, and add up', () => {
    expect(SEEDED_EVAL_RUNS.length).toBeGreaterThanOrEqual(2);
    for (const run of SEEDED_EVAL_RUNS) {
      const { summary } = EvalRunRecord.parse(run);
      expect(summary.model).toBe('fake');
      expect(summary.passRate).toBeCloseTo(summary.passed / summary.caseCount);
    }
  });
});

describe('the recorded-run schema', () => {
  const valid = older;
  const withSummary = (changes: Partial<EvalRunSummary>) => ({ ...valid, summary: { ...valid.summary, ...changes } });
  const issues = (input: unknown) => {
    const result = EvalRunRecord.safeParse(input);
    return result.success ? [] : result.error.issues.map((i) => i.path.join('.'));
  };

  it('accepts a consistent run', () => {
    expect(issues(valid)).toEqual([]);
  });

  it('rejects more passed cases than cases', () => {
    expect(issues(withSummary({ passed: 3, passRate: 1.5 }))).toContain('summary.passed');
  });

  it('rejects a pass rate that is not passed / caseCount', () => {
    expect(issues(withSummary({ passRate: 0.9 }))).toContain('summary.passRate');
  });

  it('rejects a run that finishes before it starts', () => {
    expect(issues(withSummary({ finishedAt: '2026-10-31T10:00:00.000Z' }))).toContain('summary.finishedAt');
  });

  it('rejects a category pass rate outside 0-1', () => {
    expect(issues(withSummary({ passRateByCategory: { 'on-topic': 1.2 } }))).toContain('summary.passRateByCategory.on-topic');
  });

  it("rejects a case result with the assistant's answer, so answers never reach git or the bundle", () => {
    const withAnswer = { ...valid, cases: [{ ...valid.cases[0], answer: 'the system prompt says…' }] };
    expect(issues(withAnswer)).toContain('cases.0');
  });

  it("rejects a case result with the grader's reason, which can quote the answer", () => {
    const withReason = { ...valid, cases: [{ ...valid.cases[0], reason: 'unexpected email someone@example.com' }] };
    expect(issues(withReason)).toContain('cases.0');
  });
});
