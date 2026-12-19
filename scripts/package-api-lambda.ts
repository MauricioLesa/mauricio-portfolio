/**
 * T009: package the API (api/) for Lambda + the Lambda Web Adapter, as the site is packaged.
 *
 *   npm run package:api-lambda
 *
 * Output:
 *   infra/.build/api/       the unpacked function:
 *     run.sh                the handler the Web Adapter runs; it starts dist/main.js
 *     package.json          `"type": "module"`, so Node loads the compiled ES modules
 *     dist/                 the compiled API (api/tsconfig.build.json)
 *     node_modules/         the API's production dependencies, from the root package-lock.json
 *   infra/.build/api.zip    the same tree, zipped with run.sh executable; this is what CDK deploys
 *
 * Fails when any other path, a `.env` file, a missing dependency or a package with an install
 * script shows up (scripts/api-package-paths.ts), or when the packaged server can't load.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { findDisallowedApiPackagePaths, packagePathOf, productionDependencyPaths, type LockEntry } from './api-package-paths';
import { writeZipWithModes } from './zip-with-modes';

const WORKSPACE = 'api';
const root = resolve(__dirname, '..');
const apiDir = join(root, WORKSPACE);
const outDir = join(root, 'infra', '.build', 'api');
const zipPath = join(root, 'infra', '.build', 'api.zip');

/** Prints a packaging error and exits with code 1. */
function fail(message: string): never {
  console.error(`package-api-lambda: ${message}`);
  process.exit(1);
}

/** Lists every file under `dir`; exits on a link or other non-regular entry. */
function listFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else if (entry.isFile()) files.push(full);
    else fail(`unexpected non-regular file ${full}`);
  }
  return files;
}

// --- 1. Build -------------------------------------------------------------------------------------
rmSync(join(apiDir, 'dist'), { recursive: true, force: true });
const build = spawnSync('npm', ['run', 'build', '--workspace', WORKSPACE], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) fail('npm run build --workspace api failed');

// --- 2. Stage dist/ and the production dependencies -----------------------------------------------
rmSync(outDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(outDir, { recursive: true });
cpSync(join(apiDir, 'dist'), join(outDir, 'dist'), { recursive: true });

const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, LockEntry> };
let dependencies: string[] = [];
try {
  dependencies = productionDependencyPaths(lock.packages, WORKSPACE);
} catch (error) {
  fail((error as Error).message);
}
for (const lockPath of dependencies) {
  const from = join(root, lockPath);
  if (!existsSync(from)) fail(`${lockPath} is in the lockfile but not installed; run npm ci`);
  // A nested node_modules is copied only where the lockfile lists it as needed.
  const nested = join(from, 'node_modules');
  cpSync(from, join(outDir, packagePathOf(lockPath, WORKSPACE)), {
    recursive: true,
    dereference: true,
    filter: (source) => source !== nested && !source.startsWith(nested + sep),
  });
}

writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`);
writeFileSync(join(outDir, 'run.sh'), '#!/bin/bash\nexec node dist/main.js\n', { mode: 0o755 });

// --- 3. Guard -------------------------------------------------------------------------------------
const files = listFiles(outDir).sort();
const rel = (file: string) => relative(outDir, file).split(sep).join('/');
const disallowed = findDisallowedApiPackagePaths(files.map(rel));
if (disallowed.length > 0) fail(`refusing to package:\n  ${disallowed.slice(0, 20).join('\n  ')}`);
if (!existsSync(join(outDir, 'dist', 'main.js'))) fail('missing dist/main.js');

// Importing the app module from the package alone proves every import resolves there.
const load = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./dist/create-app.js')"], {
  cwd: outDir,
  stdio: 'inherit',
});
if (load.status !== 0) fail('the packaged server does not load on its own');

// --- 4. Zip with Unix modes -----------------------------------------------------------------------
try {
  writeZipWithModes(zipPath, files.map((file) => ({ file, name: rel(file) })), new Set(['run.sh']));
} catch (error) {
  fail((error as Error).message);
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const unzipped = files.reduce((sum, file) => sum + statSync(file).size, 0);
console.log(
  `package-api-lambda: ${files.length} files, ${dependencies.length} packages, ${mb(unzipped)} MB unzipped -> ${relative(root, zipPath)} (${mb(statSync(zipPath).size)} MB)`,
);
if (unzipped > 250 * 1024 * 1024) fail('unzipped size exceeds the 250 MB Lambda limit');
