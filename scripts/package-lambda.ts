/**
 * T034: package the Next.js standalone build for Lambda + the Lambda Web Adapter.
 *
 *   npm run build && npm run package:lambda
 *
 * Output:
 *   infra/.build/lambda/      the unpacked function (server.js, run.sh, .next/, node_modules/, public/)
 *   infra/.build/lambda.zip   the same tree, zipped with Unix file modes; this is what CDK deploys
 *
 * Analysis I2 (2026-11-14, option A): the standalone output omits `public/` and
 * `.next/static/`, so both are copied in and the function can serve any path. CloudFront still serves
 * `/_next/static/*` from S3.
 *
 * The zip is written by scripts/zip-with-modes.ts, which keeps run.sh executable.
 *
 * Never packaged: `.env*` files, drafts-later/, tests/, src/, the API or .claude/ (scripts/package-guards.ts). The
 * script fails if one shows up. It also fails without public/cv.pdf, so a deploy never ships without
 * the CV: run `npm run cv:pdf` before `next build`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { copyWithoutSymlinks } from './copy-without-symlinks';
import { findForbiddenPackagePaths } from './package-guards';
import { findWrongCanonicals, hasAnyCanonical } from './site-url-check';
import { writeZipWithModes } from './zip-with-modes';

const root = resolve(__dirname, '..');
const standalone = join(root, '.next', 'standalone');
const buildDir = join(root, 'infra', '.build');
const outDir = join(buildDir, 'lambda');
const zipPath = join(buildDir, 'lambda.zip');

/** Prints a package-lambda error and exits with code 1. */
function fail(message: string): never {
  console.error(`package-lambda: ${message}`);
  process.exit(1);
}

/** Lists every file under `dir`; exits if it finds a link or other non-regular entry. */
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

/** Copies a build folder into the package with symlinks replaced by real files; exits on error. */
function copyIntoPackage(from: string, to: string): void {
  try {
    copyWithoutSymlinks(from, to, root);
  } catch (error) {
    fail((error as Error).message);
  }
}

// --- 1. Assemble the function directory ----------------------------------------------------------
if (!existsSync(join(standalone, 'server.js'))) {
  fail('.next/standalone/server.js not found. Run `npm run build` first (next.config.ts needs output: "standalone").');
}

// Only this script's outputs: infra/.build also holds the API package (scripts/package-api-lambda.ts).
rmSync(outDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(buildDir, { recursive: true });

// Next writes .next/node_modules/<package>-<hash> as a symlink; the zip needs the real folder.
copyIntoPackage(standalone, outDir);
copyIntoPackage(join(root, '.next', 'static'), join(outDir, '.next', 'static'));
if (existsSync(join(root, 'public'))) copyIntoPackage(join(root, 'public'), join(outDir, 'public'));

writeFileSync(join(outDir, 'run.sh'), '#!/bin/bash\nexec node server.js\n', { mode: 0o755 });

// --- 2. Guard against leaking private files ------------------------------------------------------
const files = listFiles(outDir).sort();
const rel = (file: string) => relative(outDir, file).split(sep).join('/');
const leaked = findForbiddenPackagePaths(files.map(rel));
if (leaked.length > 0) fail(`refusing to package private files:\n  ${leaked.join('\n  ')}`);

// The assistant's tools read content/ at request time (pages are prerendered), so Next's file
// tracing must have copied it into the standalone output. Fail here rather than in production.
for (const required of ['server.js', 'run.sh', '.next/BUILD_ID', 'content/cv.mdx']) {
  if (!existsSync(join(outDir, required))) fail(`missing ${required} in ${outDir}`);
}
if (!existsSync(join(outDir, 'public', 'cv.pdf'))) {
  fail('missing public/cv.pdf. Run `npm run cv:pdf`, then `npm run build`, before packaging.');
}

// Canonical URLs are baked in at build time, so a build with the wrong site URL misleads search engines.
const PRERENDERED_DIR = '.next/server/app/';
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
  `package-lambda: ${files.length} files, ${mb(unzipped)} MB unzipped -> ${relative(root, zipPath)} (${mb(statSync(zipPath).size)} MB)`,
);
if (unzipped > 250 * 1024 * 1024) fail('unzipped size exceeds the 250 MB Lambda limit');
