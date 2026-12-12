import { copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

/**
 * Copies `src` to `dest` with every symlink (and Windows junction) replaced by a copy of what it
 * points to, so the result holds only regular files and directories. Used by package-lambda.ts: the
 * Lambda zip cannot hold links, and Next's standalone output has some (for example
 * `.next/node_modules/next-mdx-remote-<hash>`, which Turbopack's server chunks require by that name).
 *
 * Not `cpSync(..., { dereference: true })`: without a filter, Node 22.23 copies directories in C++
 * (cpSyncCopyDir in src/node_file.cc), which recreates nested symlinks as links whatever `dereference`
 * says. Windows only looked fine because a junction is not a symlink to that code, so it was copied
 * as a directory. A dummy filter would force Node's JavaScript path, but cpSync would still not check
 * where links point or catch cycles, which the zip needs.
 *
 * Throws when a link points outside `allowedRoot` (the zip must not pick up files from elsewhere on the
 * machine), when a link is dangling or loops, when a directory contains itself through a link, and on
 * any other kind of entry (socket, FIFO, device).
 */
export function copyResolved(src: string, dest: string, allowedRoot: string): void {
  const realRoot = realpathSync(allowedRoot);
  copyEntry(src, dest, realRoot, new Set());
}

function copyEntry(src: string, dest: string, realRoot: string, ancestors: Set<string>): void {
  let real: string;
  try {
    real = realpathSync(src);
  } catch (error) {
    throw new Error(`cannot resolve ${src}: ${(error as NodeJS.ErrnoException).code ?? error}`);
  }
  if (lstatSync(src).isSymbolicLink() && !isInside(realRoot, real)) {
    throw new Error(`${src} links to ${real}, outside ${realRoot}`);
  }

  const stats = statSync(real);
  if (stats.isFile()) {
    copyFileSync(real, dest);
  } else if (stats.isDirectory()) {
    if (ancestors.has(real)) throw new Error(`${src} links back to its own ancestor ${real}`);
    mkdirSync(dest, { recursive: true });
    const childAncestors = new Set(ancestors).add(real);
    for (const name of readdirSync(src)) copyEntry(join(src, name), join(dest, name), realRoot, childAncestors);
  } else {
    throw new Error(`unexpected non-regular file ${src}`);
  }
}

function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
