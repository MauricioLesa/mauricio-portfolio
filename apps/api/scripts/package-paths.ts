// Pure helpers for scripts/package-lambda.ts: which installed packages the API needs at run
// time, and which paths may be in its package.

import { ENV_FILE_PATTERN } from '../../../tools/lambda-package/env-files.js';

/** The parts of a package-lock.json (v3) entry this file reads. */
export interface LockEntry {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  readonly hasInstallScript?: boolean;
  readonly link?: boolean;
}

/** Finds where Node resolves `name` from the lock path `from`, as npm laid it out; undefined if absent. */
function resolveInLock(packages: Record<string, LockEntry>, from: string, name: string): string | undefined {
  let dir = from;
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[candidate] && !packages[candidate].link) return candidate;
    if (!dir) return undefined;
    // Up one level: `node_modules/a/node_modules/b` → `node_modules/a`; `node_modules/a` or `apps/api` → the root.
    const nested = dir.lastIndexOf('/node_modules/');
    dir = nested === -1 ? '' : dir.slice(0, nested);
  }
}

/**
 * Lists the lock paths of every package the workspace needs at run time: its `dependencies` and,
 * recursively, theirs, their optional dependencies when installed, and their required (non-optional) peers.
 * Throws when a required package is missing or one runs an install script (native code built for
 * this machine, not for Lambda's arm64 Linux).
 */
export function productionDependencyPaths(packages: Record<string, LockEntry>, workspace: string): string[] {
  const root = packages[workspace];
  if (!root) throw new Error(`workspace ${workspace} is not in the lockfile`);
  const found = new Set<string>();
  const queue: Array<{ from: string; name: string; required: boolean }> = Object.keys(root.dependencies ?? {}).map((name) => ({
    from: workspace,
    name,
    required: true,
  }));
  while (queue.length > 0) {
    const { from, name, required } = queue.shift()!;
    const path = resolveInLock(packages, from, name);
    if (!path) {
      if (required) throw new Error(`${name} (needed by ${from}) is not installed`);
      continue;
    }
    if (found.has(path)) continue;
    const entry = packages[path]!;
    if (entry.hasInstallScript) throw new Error(`${path} runs an install script; it can't be packaged for Lambda from here`);
    found.add(path);
    for (const dep of Object.keys(entry.dependencies ?? {})) queue.push({ from: path, name: dep, required: true });
    for (const dep of Object.keys(entry.optionalDependencies ?? {})) queue.push({ from: path, name: dep, required: false });
    // Optional peers are left out: a package that wants one lists it in its own dependencies (as the API does for pg).
    for (const dep of Object.keys(entry.peerDependencies ?? {})) {
      if (!entry.peerDependenciesMeta?.[dep]?.optional) queue.push({ from: path, name: dep, required: true });
    }
  }
  return [...found].sort();
}

/** Where a lock path lands in the package: the workspace's own node_modules and the root's both become `node_modules/`. */
export function packagePathOf(lockPath: string, workspace: string): string {
  return lockPath.startsWith(`${workspace}/`) ? lockPath.slice(workspace.length + 1) : lockPath;
}

/** Lists the package paths two lock paths would both be copied to, e.g. `apps/api/node_modules/zod` and `node_modules/zod`. */
export function findPackagePathClashes(lockPaths: readonly string[], workspace: string): string[] {
  const seen = new Set<string>();
  const clashes = new Set<string>();
  for (const lockPath of lockPaths) {
    const packagePath = packagePathOf(lockPath, workspace);
    if (seen.has(packagePath)) clashes.add(packagePath);
    seen.add(packagePath);
  }
  return [...clashes];
}

const ALLOWED_TOP_LEVEL = ['dist/', 'node_modules/'];
const ALLOWED_FILES = ['run.sh', 'package.json'];

/** Lists the package paths that may not ship: anything outside dist/, node_modules/, run.sh and package.json, and any `.env` file. */
export function findDisallowedApiPackagePaths(packagePaths: readonly string[]): string[] {
  return packagePaths.filter(
    (path) => ENV_FILE_PATTERN.test(path) || !(ALLOWED_FILES.includes(path) || ALLOWED_TOP_LEVEL.some((dir) => path.startsWith(dir))),
  );
}
