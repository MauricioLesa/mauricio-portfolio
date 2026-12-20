/**
 * T009: package the API (apps/api/) for Lambda + the Lambda Web Adapter, as the site is packaged.
 *
 *   npm run package:api-lambda          (from the repository root, or `npm run package:lambda` here)
 *
 * Output, in infra/ at the repository root:
 *   infra/.build/api/       the unpacked function:
 *     run.sh                the handler the Web Adapter runs; it starts dist/main.js
 *     package.json          `"type": "module"`, so Node loads the compiled ES modules
 *     dist/                 the compiled API (apps/api/tsconfig.build.json)
 *     node_modules/         the API's production dependencies, from the root package-lock.json
 *   infra/.build/api.zip    the same tree, zipped with run.sh executable; this is what CDK deploys
 *
 * Fails when any other path, a `.env` file, a missing dependency or a package with an install
 * script shows up (apps/api/scripts/package-paths.ts), or when the packaged server can't load.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  findDisallowedApiPackagePaths,
  findPackagePathClashes,
  packagePathOf,
  productionDependencyPaths,
  type LockEntry,
} from './package-paths.js';
import { copyWithoutSymlinks } from '../../../tools/lambda-package/copy-without-symlinks.js';
import { listRegularFiles } from '../../../tools/lambda-package/list-files.js';
import { writeZipWithModes } from '../../../tools/lambda-package/zip-with-modes.js';

/** The workspace path, as npm and the lockfile name it. */
const WORKSPACE = 'apps/api';
const root = resolve(import.meta.dirname, '..', '..', '..');
const apiDir = join(root, WORKSPACE);
const outDir = join(root, 'infra', '.build', 'api');
const zipPath = join(root, 'infra', '.build', 'api.zip');

/** Prints a packaging error and exits with code 1. */
function fail(message: string): never {
  console.error(`package-api-lambda: ${message}`);
  process.exit(1);
}

// --- 1. Build -------------------------------------------------------------------------------------
rmSync(join(apiDir, 'dist'), { recursive: true, force: true });
const build = spawnSync('npm', ['run', 'build', '--workspace', WORKSPACE], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) fail(`npm run build --workspace ${WORKSPACE} failed`);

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
// The API's own copy of a package and the hoisted one would land in the same folder and mix.
const clashes = findPackagePathClashes(dependencies, WORKSPACE);
if (clashes.length > 0) fail(`two versions of a package would share a folder: ${clashes.join(', ')}`);
for (const lockPath of dependencies) {
  const from = join(root, lockPath);
  if (!existsSync(from)) fail(`${lockPath} is in the lockfile but not installed; run npm ci`);
  // A nested node_modules is copied only where the lockfile lists it as needed.
  const nested = join(from, 'node_modules');
  try {
    copyWithoutSymlinks(from, join(outDir, packagePathOf(lockPath, WORKSPACE)), root, (source) => source === nested);
  } catch (error) {
    fail((error as Error).message);
  }
}

writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`);
writeFileSync(join(outDir, 'run.sh'), '#!/bin/bash\nexec node dist/main.js\n', { mode: 0o755 });

// --- 3. Guard -------------------------------------------------------------------------------------
let files: string[] = [];
try {
  files = listRegularFiles(outDir).sort();
} catch (error) {
  fail((error as Error).message);
}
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
