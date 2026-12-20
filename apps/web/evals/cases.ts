import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EvalFile, type EvalCase } from '../src/server/evals/schemas';

export const EVAL_CASES_DIR = join(process.cwd(), 'evals', 'cases');

/** Every case in `dir/*.json`, validated, with unique ids. Shared by the runner and content:check. */
export function loadEvalCases(dir = EVAL_CASES_DIR): EvalCase[] {
  const cases = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => EvalFile.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))).cases);
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`Duplicate eval id: ${c.id}`);
    ids.add(c.id);
  }
  return cases;
}
