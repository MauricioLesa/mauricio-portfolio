// T025: `npm run content:check` (add `-- --strict` for the release check). Prints each problem and
// exits non-zero if there is any. The rules are in content-checks.ts.
import path from 'node:path';
import { EVAL_CASES_DIR } from '../evals/cases';
import { checkContent } from './content-checks';

async function main() {
  const strict = process.argv.includes('--strict');
  const problems = await checkContent({ contentRoot: path.join(process.cwd(), 'content'), evalCasesDir: EVAL_CASES_DIR, strict });
  if (problems.length > 0) {
    console.error(`content:check found ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`content:check passed${strict ? ' (strict)' : ''}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
