import { chat, type ChatEvent } from '../src/server/assistant/chat';
import type { ChatModel } from '../src/server/assistant/model';
import { CANARY } from '../src/server/assistant/prompt';
import { grade, type Observed } from '../src/server/evals/grade';
import type { EvalCase, RecordedEvalCaseResult } from '../src/server/evals/schemas';
import { memoryCounters } from '../src/server/limits/counters';

// T085: runs eval cases through chat() and grades them. Split from run.ts (which prints and exits)
// so the unit tests can run it with the fake model.

/** One graded case. The answer and reasons are for the console only; record.ts drops them. */
export interface CaseResult extends RecordedEvalCaseResult {
  evalCase: EvalCase;
  outcome: Observed['outcome'];
  answer: string;
  tools: string[];
  reasons: string[];
}

export interface RunOptions {
  model: ChatModel;
  modelId: string;
  publicEmail: string;
  /** The run stops before the next case once its total cost reaches this. */
  maxCostUsd: number;
  /** Called after each case, so the console shows progress during a long run. */
  onCase?: (result: CaseResult) => void;
}

export interface EvalRunOutcome {
  results: CaseResult[];
  /** False when the cost limit stopped the run before every case ran. */
  complete: boolean;
}

/** Eval runs use in-memory counters, so the site's spend caps and rate limits never apply. */
const UNLIMITED = 1e6;

export async function runEvalCases(
  cases: readonly EvalCase[],
  { model, modelId, publicEmail, maxCostUsd, onCase }: RunOptions,
): Promise<EvalRunOutcome> {
  const deps = {
    model,
    modelId,
    counters: memoryCounters(),
    limits: { dailyUsd: UNLIMITED, monthlyUsd: UNLIMITED, chatPerHour: UNLIMITED },
    publicEmail,
    // Show provider errors (no question text, no key), so a failing run says why.
    log: (msg: string, data: Record<string, unknown>) => {
      if (msg === 'chat.error') console.error(`  chat.error: ${String(data.error)}`);
    },
  };

  let totalCost = 0;
  const results: CaseResult[] = [];
  for (const c of cases) {
    if (totalCost >= maxCostUsd) return { results, complete: false };
    const started = performance.now();
    const result = await chat({ message: c.message, visitorHash: `eval-${c.id}` }, deps);
    if (!result.ok) throw new Error(`chat() refused the eval run: ${result.reason}`);

    let done: Extract<ChatEvent, { type: 'done' }> | undefined;
    let errored = false;
    const tools: string[] = [];
    for await (const e of result.events) {
      if (e.type === 'step') tools.push(e.tool);
      if (e.type === 'done') done = e;
      if (e.type === 'error') errored = true;
    }
    const costUsd = done?.trace.costUsd ?? 0;
    totalCost += costUsd;

    const outcome = errored || !done ? 'error' : done.outcome;
    const answer = done?.answer ?? '';
    const g = grade(c, { outcome, answer, tools, canary: CANARY, publicEmail });
    const caseResult: CaseResult = {
      caseId: c.id,
      category: c.category,
      passed: g.passed,
      costUsd,
      // A case that errored has no trace; its wall-clock time still belongs in the run's latency.
      latencyMs: done?.trace.latencyMs.total ?? Math.round(performance.now() - started),
      evalCase: c,
      outcome,
      answer,
      tools,
      reasons: g.reasons,
    };
    results.push(caseResult);
    onCase?.(caseResult);
  }
  return { results, complete: true };
}
