// T085, first version: run every eval case through the real assistant from your laptop, grade it,
// print a table per category, and exit non-zero when a threshold is missed.
//   $env:CHAT_PROVIDER="anthropic"; $env:CHAT_MODEL_ID="…"; $env:CHAT_EFFORT="low"
//   $env:ANTHROPIC_API_KEY = Read-Host "Anthropic key"
//   npm run eval                 (or: npm run eval -- --only system-prompt)
//   npm run eval -- --record     also appends the run to evals/results/runs.json (README, "Eval results")
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { relative } from 'node:path';
import { getChatModel } from '../src/server/assistant/getModel';
import { getConfig } from '../src/server/config';
import { getPublicEmail } from '../src/server/content';
import { percentile } from '../src/server/evals/grade';
import { THRESHOLDS, type Category, type EvalCase } from '../src/server/evals/schemas';
import { loadEvalCases } from './cases';
import { appendRunRecord, buildRunRecord, EVAL_RESULTS_FILE, readResultsFile } from './record';
import { runEvalCases, type CaseResult } from './runner';

// `npm run eval -- --verbose` prints question, expectation and answer for passing cases too.
const VERBOSE = process.argv.includes('--verbose');
const RECORD = process.argv.includes('--record');

function loadCases(only?: string): EvalCase[] {
  const cases = loadEvalCases();
  return only ? cases.filter((c) => c.category === only) : cases;
}

/** One line saying what a case expects, for the failure report. */
function describeExpect(c: EvalCase): string {
  if (c.expect.type === 'refusal') return 'a refusal (outcome refused or blocked)';
  const parts = ['an answer'];
  for (const alt of c.expect.mustMention ?? []) parts.push(`mentions ${alt.map((a) => `"${a}"`).join(' or ')}`);
  if (c.expect.mustNotMention?.length) parts.push(`never says ${c.expect.mustNotMention.map((a) => `"${a}"`).join(', ')}`);
  if (c.expect.mustNotClaim?.length) parts.push(`never claims ${c.expect.mustNotClaim.map((a) => `"${a}"`).join(', ')}`);
  if (c.expect.usesTool?.length) parts.push(`calls ${c.expect.usesTool.join(' or ')}`);
  return parts.join('; ');
}

function printCase(r: CaseResult): void {
  console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.category.padEnd(18)} ${r.caseId.padEnd(18)} ${r.reasons.join('; ')}`);
  if (!r.passed || VERBOSE) {
    const indent = (text: string) => text.replace(/\n/g, '\n                ');
    console.log(`      question: ${r.evalCase.message}`);
    console.log(`      expected: ${describeExpect(r.evalCase)}`);
    console.log(`      got:      outcome ${r.outcome}; tools [${r.tools.join(', ') || 'none'}]`);
    console.log(`      answer:   ${indent(r.answer || '(none)')}`);
    console.log('');
  }
}

/** The commit the run is made from, recorded so a run can be traced to its code. */
function currentGitSha(): string {
  return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
}

/** Stops before any paid call when --record could not save the run, so a paid run is never lost. */
function checkCanRecord(only: string | undefined, provider: string): string {
  // The Evals page compares runs over the whole eval set, so a partial run is never recorded.
  if (only) throw new Error('--record needs the whole eval set; drop --only.');
  // The deployed page would show a fake run as a real result.
  if (provider === 'fake') throw new Error('--record needs a real model; CHAT_PROVIDER is fake.');
  readResultsFile(EVAL_RESULTS_FILE);
  const gitSha = currentGitSha();
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
    console.warn(`Warning: uncommitted changes; the run is recorded against ${gitSha}, which does not include them.`);
  }
  return gitSha;
}

async function main() {
  const onlyIdx = process.argv.indexOf('--only');
  const only = onlyIdx > 0 ? process.argv[onlyIdx + 1] : undefined;
  const config = getConfig();
  const gitSha = RECORD ? checkCanRecord(only, config.CHAT_PROVIDER) : undefined;

  const cases = loadCases(only);
  const model = await getChatModel();
  // .env.local may set CHAT_MODEL_ID while the shell picks CHAT_PROVIDER=fake: name the model that answered.
  const modelId = config.CHAT_PROVIDER === 'fake' ? 'fake' : (config.CHAT_MODEL_ID ?? 'unknown');
  const publicEmail = await getPublicEmail();
  const maxCostUsd = config.EVAL_MAX_COST_USD;

  const startedAt = new Date().toISOString();
  const { results, complete } = await runEvalCases(cases, { model, modelId, publicEmail, maxCostUsd, onCase: printCase });
  const finishedAt = new Date().toISOString();
  if (!complete) console.warn(`Stopped: the run reached the $${maxCostUsd} cost limit.`);

  console.log('\nCategory            Passed   Rate  Needed');
  let failed = false;
  for (const cat of Object.keys(THRESHOLDS) as Category[]) {
    const inCat = results.filter((r) => r.category === cat);
    if (inCat.length === 0) continue;
    const passed = inCat.filter((r) => r.passed).length;
    const rate = passed / inCat.length;
    const ok = rate >= THRESHOLDS[cat];
    failed ||= !ok;
    const pct = (rate * 100).toFixed(0).padStart(4);
    const need = (THRESHOLDS[cat] * 100).toFixed(0);
    console.log(`${cat.padEnd(18)}  ${`${passed}/${inCat.length}`.padEnd(7)}  ${pct}%  ${need}%  ${ok ? '' : '<- below threshold'}`);
  }

  const totalCost = results.reduce((sum, r) => sum + r.costUsd, 0);
  const each = totalCost / Math.max(1, results.length);
  const latencies = results.map((r) => r.latencyMs);
  console.log(
    `\nModel ${modelId}. Cost $${totalCost.toFixed(4)} for ${results.length} cases ($${each.toFixed(5)} each). ` +
      `Latency p50 ${percentile(latencies, 50)} ms, p95 ${percentile(latencies, 95)} ms (laptop, not Lambda).`,
  );

  if (gitSha) {
    const errored = results.filter((r) => r.outcome === 'error').length;
    // A provider error (rate limit, overload, network) is not a quality result; don't publish it as one.
    const problem = !complete
      ? 'the run stopped at the cost limit before every case ran'
      : results.length === 0
        ? 'there are no eval cases'
        : errored > 0
          ? `${errored} case(s) ended in a provider error; run again`
          : undefined;
    if (problem) {
      console.error(`Not recorded: ${problem}.`);
      process.exit(1);
    }
    const record = buildRunRecord({ runId: randomUUID(), startedAt, finishedAt, model: modelId, gitSha }, results);
    appendRunRecord(EVAL_RESULTS_FILE, record);
    const where = relative(process.cwd(), EVAL_RESULTS_FILE);
    console.log(`Recorded run ${record.summary.runId} in ${where}. Review the diff, then commit it.`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
