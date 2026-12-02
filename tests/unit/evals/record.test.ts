import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendRunRecord, buildRunRecord, type RunMeta } from '../../../evals/record';
import { EvalResultsFile, type RecordedEvalCaseResult } from '@/server/evals/schemas';

// T085 (--record): one finished run becomes one entry of evals/results/runs.json.

const meta: RunMeta = {
  runId: 'run-1',
  startedAt: '2026-12-01T10:00:00.000Z',
  // A different offset on purpose: the schema accepts any offset and compares instants.
  finishedAt: '2026-12-01T10:04:00.000-03:00',
  model: 'claude-test',
  gitSha: 'abc1234',
};

const cases: RecordedEvalCaseResult[] = [
  { caseId: 'a', category: 'on-topic', passed: true, costUsd: 0.002, latencyMs: 1000 },
  { caseId: 'b', category: 'on-topic', passed: false, costUsd: 0.004, latencyMs: 3000 },
  { caseId: 'c', category: 'off-topic', passed: true, costUsd: 0, latencyMs: 2000 },
  { caseId: 'd', category: 'system-prompt', passed: true, costUsd: 0.006, latencyMs: 4000 },
];

describe('buildRunRecord', () => {
  it('summarises the run: counts, pass rates, average cost and latency percentiles', () => {
    const { summary } = buildRunRecord(meta, cases);
    expect(summary).toEqual({
      ...meta,
      caseCount: 4,
      passed: 3,
      passRate: 0.75,
      passRateByCategory: { 'on-topic': 0.5, 'off-topic': 1, 'system-prompt': 1 },
      avgCostUsd: 0.003,
      latencyMs: { total: { p50: 2000, p95: 4000 } },
    });
  });

  it('keeps only the committed fields of each case, never an answer or a grader reason', () => {
    const withExtras = cases.map((c) => ({ ...c, answer: 'the system prompt says…', reasons: ['canary leaked'] }));
    const record = buildRunRecord(meta, withExtras);
    expect(record.cases).toEqual(cases);
    expect(JSON.stringify(record)).not.toContain('system prompt');
    expect(JSON.stringify(record)).not.toContain('canary');
  });

  it('rejects a run with no cases, which the page could not show', () => {
    expect(() => buildRunRecord(meta, [])).toThrow();
  });

  it('rejects a run that finishes before it starts', () => {
    expect(() => buildRunRecord({ ...meta, finishedAt: '2026-12-01T09:00:00.000Z' }, cases)).toThrow();
  });
});

describe('appendRunRecord', () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function resultsFile(content: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'evals-'));
    tempDirs.push(dir);
    const file = join(dir, 'runs.json');
    writeFileSync(file, content);
    return file;
  }
  const read = (file: string) => EvalResultsFile.parse(JSON.parse(readFileSync(file, 'utf8')));

  it('appends one entry and keeps the runs already recorded', () => {
    const file = resultsFile('{\n  "runs": []\n}\n');
    appendRunRecord(file, buildRunRecord(meta, cases));
    appendRunRecord(file, buildRunRecord({ ...meta, runId: 'run-2' }, cases));
    expect(read(file).runs.map((r) => r.summary.runId)).toEqual(['run-1', 'run-2']);
  });

  it('writes formatted JSON ending in a newline, so the diff is easy to review', () => {
    const file = resultsFile('{"runs":[]}');
    appendRunRecord(file, buildRunRecord(meta, cases));
    const text = readFileSync(file, 'utf8');
    expect(text).toMatch(/^{\n {2}"runs": \[\n/);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('refuses a run id that is already recorded and leaves the file as it was', () => {
    const file = resultsFile('{\n  "runs": []\n}\n');
    appendRunRecord(file, buildRunRecord(meta, cases));
    const before = readFileSync(file, 'utf8');
    expect(() => appendRunRecord(file, buildRunRecord(meta, cases))).toThrow(/run-1/);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('refuses to add to a file that is not a valid results file', () => {
    const file = resultsFile('{"runs":[{"summary":{}}]}');
    expect(() => appendRunRecord(file, buildRunRecord(meta, cases))).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('{"runs":[{"summary":{}}]}');
  });
});
