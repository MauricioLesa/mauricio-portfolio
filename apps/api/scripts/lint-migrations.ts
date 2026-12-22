/**
 * Checks every migration step with AWS's Aurora DSQL linter (@aws/dsql-lint), which flags SQL that DSQL
 * does not support, such as a plpgsql function or a synchronous index:
 *
 *   npm run lint:migrations          (in apps/api)
 *
 * The steps are rendered for DSQL with a placeholder role ARN and piped to the linter; nothing is written
 * to disk. It exits with the linter's code (1 when it finds errors or warnings). It does not run the SQL, so mistakes
 * that only fail at run time (calling a procedure with SELECT, for example) are left to the tests.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { MIGRATION_STEPS } from '../src/platform/db/migrations/steps.js';

const PLACEHOLDER_CONTEXT = { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' };

const statements = MIGRATION_STEPS.map((step) => (typeof step.sql === 'function' ? step.sql(PLACEHOLDER_CONTEXT) : step.sql));

// The package's own launcher picks the binary for this platform; run it with this Node, as npx would.
const launcher = join(dirname(createRequire(import.meta.url).resolve('@aws/dsql-lint/package.json')), 'bin', 'dsql-lint');
const result = spawnSync(process.execPath, [launcher, '-'], { input: `${statements.join('\n;\n\n')}\n;\n`, stdio: ['pipe', 'inherit', 'inherit'] });

if (result.error) {
  console.error(`lint-migrations: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
