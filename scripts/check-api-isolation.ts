/**
 * T008: the site's type check, lint, unit tests and e2e tests must never pick up the API workspace.
 *
 *   npm run check:api-isolation
 *
 * Asks each tool which files it would use (tsc for the site and for infra, ESLint, Vitest,
 * Playwright) and fails if any is under api/ or the workspace link node_modules/mauricio-portfolio-api/.
 * The Lambda package, including what Next traces into .next/standalone, has its own guard
 * (scripts/package-guards.ts). Needs no build and no network.
 */
import { execFileSync } from 'node:child_process';
import { ESLint } from 'eslint';
import { findApiPaths } from './api-isolation';

const root = process.cwd();

/** Runs a command and returns its standard output. */
function run(command: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
}

type PlaywrightSuite = { file?: string; suites?: PlaywrightSuite[] };

/** Every spec file in Playwright's JSON report, as absolute paths. */
function playwrightFiles(): string[] {
  // A base URL means no web server and no build: listing only.
  const report = JSON.parse(
    run('npx', ['playwright', 'test', '--list', '--reporter=json'], { PLAYWRIGHT_BASE_URL: 'http://127.0.0.1:9' }),
  ) as { config: { rootDir: string }; suites: PlaywrightSuite[] };
  const files: string[] = [];
  const walk = (suite: PlaywrightSuite) => {
    if (suite.file) files.push(`${report.config.rootDir}/${suite.file}`);
    suite.suites?.forEach(walk);
  };
  report.suites.forEach(walk);
  return files;
}

async function main(): Promise<void> {
  const apiFiles = run('git', ['ls-files', 'api']).split('\n').filter(Boolean);
  if (apiFiles.length === 0) throw new Error('git ls-files found no file under api/: run from the repository root.');

  const eslint = new ESLint();
  const linted: string[] = [];
  for (const file of apiFiles) if (!(await eslint.isPathIgnored(file))) linted.push(file);

  const used = {
    tsc: run('npx', ['tsc', '-p', 'tsconfig.json', '--listFilesOnly']).split('\n').filter(Boolean),
    'tsc infra': run('npx', ['tsc', '-p', 'infra/tsconfig.json', '--listFilesOnly']).split('\n').filter(Boolean),
    vitest: (JSON.parse(run('npx', ['vitest', 'list', '--filesOnly', '--json'])) as { file: string }[]).map((entry) => entry.file),
    playwright: playwrightFiles(),
  };
  // An empty list means the probe itself broke (e.g. a changed report format), not that the tool is clean.
  for (const [tool, files] of Object.entries(used)) if (files.length === 0) throw new Error(`${tool} listed no files: the probe is broken.`);

  let failed = false;
  for (const [tool, files] of Object.entries({ ...used, 'eslint (API files not ignored)': linted })) {
    const found = findApiPaths(files, root);
    if (found.length > 0) {
      failed = true;
      console.error(`check-api-isolation: ${tool} uses ${found.length} API file(s), e.g. ${found.slice(0, 3).join(', ')}`);
    } else {
      console.log(`check-api-isolation: ${tool} ok (${files.length} files)`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
