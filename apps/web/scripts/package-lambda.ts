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
 * Why a hand-written zip: the Web Adapter's /opt/bootstrap runs `exec "$LAMBDA_TASK_ROOT/$_HANDLER"`,
 * so run.sh must be executable inside the zip. A zip made by CDK on Windows drops the execute bit and
 * the function would fail with "permission denied". Node's zlib is enough (no extra dependency).
 *
 * Analysis I2 (2026-11-14, option A): the standalone output omits `public/` and
 * `.next/static/`, so both are copied in and the function can serve any path. CloudFront still serves
 * `/_next/static/*` from S3.
 *
 * Never packaged: `.env*` files, drafts-later/, tests/, src/ or .claude/ (scripts/package-guards.ts),
 * at the package root or in apps/web/. The
 * script fails if one shows up. It also fails without public/cv.pdf, so a deploy never ships without
 * the CV: run `npm run cv:pdf` before `next build`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { copyWithoutSymlinks } from './copy-without-symlinks';
import { findForbiddenPackagePaths } from './package-guards';
import { findWrongCanonicals, hasAnyCanonical } from './site-url-check';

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
    copyWithoutSymlinks(from, to, repoRoot);
  } catch (error) {
    fail((error as Error).message);
  }
}

// --- 1. Assemble the function directory ----------------------------------------------------------
if (!existsSync(join(standalone, APP_DIR, 'server.js'))) {
  fail(`.next/standalone/${APP_DIR}/server.js not found. Run \`npm run build\` first (next.config.ts needs output: "standalone").`);
}

rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });

// Next writes .next/node_modules/<package>-<hash> as a symlink; the zip needs the real folder.
copyIntoPackage(standalone, outDir);
copyIntoPackage(join(root, '.next', 'static'), join(appOutDir, '.next', 'static'));
if (existsSync(join(root, 'public'))) copyIntoPackage(join(root, 'public'), join(appOutDir, 'public'));

// server.js changes to its own folder on start, so content/ and public/ resolve as before.
writeFileSync(join(outDir, 'run.sh'), `#!/bin/bash\nexec node ${APP_DIR}/server.js\n`, { mode: 0o755 });

// --- 2. Guard against leaking private files ------------------------------------------------------
const files = listFiles(outDir).sort();
const rel = (file: string) => relative(outDir, file).split(sep).join('/');
const appPrefix = `${APP_DIR}/`;
// npm links the workspace into node_modules/ as well; the site must never ship a second time through it.
const workspaceLink = 'node_modules/mauricio-portfolio-web/';
const leaked = files
  .map(rel)
  .filter(
    (packagePath) =>
      packagePath.startsWith(workspaceLink) ||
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
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01, so the zip is reproducible
const UNIX_FILE = 0o100000;

const chunks: Buffer[] = [];
const central: Buffer[] = [];
let offset = 0;

for (const file of files) {
  const name = Buffer.from(rel(file), 'utf8');
  const data = readFileSync(file);
  const compressed = deflateRawSync(data, { level: 9 });
  const useDeflate = compressed.length < data.length;
  const body = useDeflate ? compressed : data;
  const crc = crc32(data);
  const mode = rel(file) === 'run.sh' ? 0o755 : 0o644;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  chunks.push(local, name, body);

  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE((3 << 8) | 20, 4); // made by: Unix, so external attrs hold the mode
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(useDeflate ? 8 : 0, 10);
  header.writeUInt16LE(DOS_TIME, 12);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(body.length, 20);
  header.writeUInt32LE(data.length, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt32LE(((UNIX_FILE | mode) << 16) >>> 0, 38);
  header.writeUInt32LE(offset, 42);
  central.push(header, name);

  offset += local.length + name.length + body.length;
  if (offset > 0xffffffff) fail('package exceeds 4 GB; zip64 is not supported');
}

if (files.length > 0xffff) fail(`too many files for a non-zip64 archive (${files.length})`);

const centralDir = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralDir.length, 12);
end.writeUInt32LE(offset, 16);

writeFileSync(zipPath, Buffer.concat([...chunks, centralDir, end]));

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const unzipped = files.reduce((sum, f) => sum + statSync(f).size, 0);
console.log(
  `package-lambda: ${files.length} files, ${mb(unzipped)} MB unzipped -> ${relative(repoRoot, zipPath)} (${mb(statSync(zipPath).size)} MB)`,
);
if (unzipped > 250 * 1024 * 1024) fail('unzipped size exceeds the 250 MB Lambda limit');
