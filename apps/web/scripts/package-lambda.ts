/**
 * T034: package the Next.js standalone build for Lambda + the Lambda Web Adapter.
 *
 *   npm run build && npm run package:lambda
 *
 * Output, in infra/ at the repository root:
 *   infra/.build/lambda/      the unpacked function: run.sh, node_modules/, and apps/web/ (server.js,
 *                             .next/, content/, public/), the repository layout Next traces from
 *   infra/.build/lambda.zip   the same tree, zipped with Unix file modes; this is what CDK deploys
 *
 * Analysis I2 (2026-11-14, option A): the standalone output omits `public/` and
 * `.next/static/`, so both are copied in and the function can serve any path. CloudFront still serves
 * `/_next/static/*` from S3.
 *
 * The zip is written by tools/lambda-package/zip-with-modes.ts, which keeps run.sh executable.
 *
 * Never packaged: `.env*` files, drafts-later/, tests/, src/ or .claude/ (at the package root or in
 * apps/web/), the API, or the workspace links (scripts/package-guards.ts). The script fails if one shows up. It also fails without public/cv.pdf, so a deploy never ships without
 * the CV: run `npm run cv:pdf` before `next build`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { copyWithoutSymlinks } from '../../../tools/lambda-package/copy-without-symlinks';
import { listRegularFiles } from '../../../tools/lambda-package/list-files';
import { findForbiddenPackagePaths } from './package-guards';
import { findWrongCanonicals, hasAnyCanonical } from './site-url-check';
import { writeZipWithModes } from '../../../tools/lambda-package/zip-with-modes';

const root = resolve(__dirname, '..');
const repoRoot = resolve(root, '..', '..');
const standalone = join(root, '.next', 'standalone');
const buildDir = join(repoRoot, 'infra', '.build');
const outDir = join(buildDir, 'lambda');
// Where the site sits in the standalone output and in the package (next.config.ts traces from the repository root).
const APP_DIR = 'apps/web';
const appOutDir = join(outDir, APP_DIR);
const zipPath = join(buildDir, 'lambda.zip');

/** Prints a package-lambda error and exits with code 1. */
function fail(message: string): never {
  console.error(`package-lambda: ${message}`);
  process.exit(1);
}

/** Copies a build folder into the package with symlinks replaced by real files; exits on error. */
function copyIntoPackage(from: string, to: string): void {
  try {
    copyWithoutSymlinks(from, to, repoRoot);
  } catch (error) {
    fail((error as Error).message);
  }
}

// --- 1. Assemble the function directory ----------------------------------------------------------
if (!existsSync(join(standalone, APP_DIR, 'server.js'))) {
  fail(`.next/standalone/${APP_DIR}/server.js not found. Run \`npm run build\` first (next.config.ts needs output: "standalone").`);
}

// Only this script's outputs: infra/.build also holds the API package (apps/api/scripts/package-lambda.ts).
rmSync(outDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(buildDir, { recursive: true });

// Next writes .next/node_modules/<package>-<hash> as a symlink; the zip needs the real folder.
copyIntoPackage(standalone, outDir);
copyIntoPackage(join(root, '.next', 'static'), join(appOutDir, '.next', 'static'));
if (existsSync(join(root, 'public'))) copyIntoPackage(join(root, 'public'), join(appOutDir, 'public'));

// server.js changes to its own folder on start, so content/ and public/ resolve as before.
writeFileSync(join(outDir, 'run.sh'), `#!/bin/bash\nexec node ${APP_DIR}/server.js\n`, { mode: 0o755 });

// --- 2. Guard against leaking private files ------------------------------------------------------
let files: string[] = [];
try {
  files = listRegularFiles(outDir).sort();
} catch (error) {
  fail((error as Error).message);
}
const rel = (file: string) => relative(outDir, file).split(sep).join('/');
// The site's private folders are refused at the package root and under apps/web/.
const appPrefix = `${APP_DIR}/`;
const leaked = files
  .map(rel)
  .filter(
    (packagePath) =>
      findForbiddenPackagePaths([packagePath.startsWith(appPrefix) ? packagePath.slice(appPrefix.length) : packagePath]).length > 0,
  );
if (leaked.length > 0) fail(`refusing to package private files:\n  ${leaked.join('\n  ')}`);

// The assistant's tools read content/ at request time (pages are prerendered), so Next's file
// tracing must have copied it into the standalone output. Fail here rather than in production.
for (const required of ['run.sh', `${APP_DIR}/server.js`, `${APP_DIR}/.next/BUILD_ID`, `${APP_DIR}/content/cv.mdx`]) {
  if (!existsSync(join(outDir, required))) fail(`missing ${required} in ${outDir}`);
}
if (!existsSync(join(appOutDir, 'public', 'cv.pdf'))) {
  fail('missing public/cv.pdf. Run `npm run cv:pdf`, then `npm run build`, before packaging.');
}

// Canonical URLs are baked in at build time, so a build with the wrong site URL misleads search engines.
const PRERENDERED_DIR = `${APP_DIR}/.next/server/app/`;
const prerendered = files
  .filter((file) => rel(file).startsWith(PRERENDERED_DIR) && file.endsWith('.html'))
  .map((file) => ({ file: rel(file), html: readFileSync(file, 'utf8') }));
if (!hasAnyCanonical(prerendered)) {
  fail(`no prerendered page under ${PRERENDERED_DIR} has a canonical URL; update scripts/site-url-check.ts for this Next.js build`);
}
let wrongCanonicals: string[] = [];
try {
  wrongCanonicals = findWrongCanonicals(prerendered, process.env.NEXT_PUBLIC_SITE_URL?.trim() || undefined);
} catch (error) {
  fail(`cannot check the canonical URLs (is NEXT_PUBLIC_SITE_URL a full https:// URL?): ${(error as Error).message}`);
}
if (wrongCanonicals.length > 0) {
  fail(
    `pages were built with the wrong site URL. Export NEXT_PUBLIC_SITE_URL (this deploy's https:// address) and run npm run build again:\n  ${wrongCanonicals.join('\n  ')}`,
  );
}

// --- 3. Zip with Unix modes ----------------------------------------------------------------------
try {
  writeZipWithModes(zipPath, files.map((file) => ({ file, name: rel(file) })), new Set(['run.sh']));
} catch (error) {
  fail((error as Error).message);
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const unzipped = files.reduce((sum, f) => sum + statSync(f).size, 0);
console.log(
  `package-lambda: ${files.length} files, ${mb(unzipped)} MB unzipped -> ${relative(repoRoot, zipPath)} (${mb(statSync(zipPath).size)} MB)`,
);
if (unzipped > 250 * 1024 * 1024) fail('unzipped size exceeds the 250 MB Lambda limit');
