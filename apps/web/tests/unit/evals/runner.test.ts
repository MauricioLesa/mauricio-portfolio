import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEvalCases } from '../../../evals/cases';
import { appendRunRecord, buildRunRecord } from '../../../evals/record';
import { runEvalCases } from '../../../evals/runner';
import { getChatModel } from '@/server/assistant/getModel';
import { EvalResultsFile } from '@/server/evals/schemas';

// T085 (--record): a run with the fake model (the unit tests pin CHAT_PROVIDER=fake) is recorded in
// a results file that validates and that the Evals page's loader shows.

async function fakeRun(maxCostUsd = 1, modelId = 'fake') {
  return runEvalCases(loadEvalCases(), {
    model: await getChatModel(),
    modelId,
    publicEmail: 'me@example.com',
    maxCostUsd,
  });
}

describe('runEvalCases with the fake model', () => {
  it('runs and grades every case', async () => {
    const { results, complete } = await fakeRun();
    expect(complete).toBe(true);
    expect(results.map((r) => r.caseId)).toEqual(loadEvalCases().map((c) => c.id));
    for (const r of results) expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('stops at the cost limit and says the run is incomplete', async () => {
    const { results, complete } = await fakeRun(0);
    expect(results).toEqual([]);
    expect(complete).toBe(false);
  });

  it('stops mid-run once the cost so far reaches the limit', async () => {
    // The fake model id is priced at 0 (FAKE_MODEL_ID), so price the fake model's token usage as a
    // real model: each case then costs a little more than nothing and the limit is hit mid-run.
    const { results, complete } = await fakeRun(1e-9, 'claude-haiku-5-5');
    expect(results[0]!.costUsd).toBeGreaterThan(0);
    expect(results).toHaveLength(1);
    expect(complete).toBe(false);
  });
});

describe('a recorded fake run on the Evals page', () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.doUnmock('../../../evals/results/runs.json');
    vi.resetModules();
  });

  it('writes a results file that validates and that the Evals page loader reads', async () => {
    const { results } = await fakeRun();
    const record = buildRunRecord(
      {
        runId: 'fake-run',
        startedAt: '2026-12-01T10:00:00.000Z',
        finishedAt: '2026-12-01T10:01:00.000Z',
        model: 'fake',
        gitSha: 'abc1234',
      },
      results,
    );
    const dir = mkdtempSync(join(tmpdir(), 'evals-'));
    tempDirs.push(dir);
    const file = join(dir, 'runs.json');
    writeFileSync(file, '{\n  "runs": []\n}\n');
    appendRunRecord(file, record);

    const written: unknown = JSON.parse(readFileSync(file, 'utf8'));
    expect(EvalResultsFile.parse(written).runs).toHaveLength(1);

    // Through the real import path, not createEvalRuns: the deployed site (AWS_MODE=real) imports
    // evals/results/runs.json, so point that import at the written file.
    vi.resetModules();
    vi.stubEnv('AWS_MODE', 'real');
    vi.doMock('../../../evals/results/runs.json', () => ({ default: written }));
    const { getEvalRuns, getEvalRun } = await import('@/server/evals/runs');
    expect(await getEvalRuns()).toEqual([record.summary]);
    expect((await getEvalRun('fake-run'))?.cases).toHaveLength(loadEvalCases().length);
  });
});
