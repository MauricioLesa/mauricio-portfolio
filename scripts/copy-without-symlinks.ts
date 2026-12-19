import { copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

// Not cpSync({ dereference: true }): on Linux, Node 22 keeps nested symlinks as links.
/**
 * Copies `src` to `dest`, replacing every symlink with a copy of its target, and leaving out the
 * source paths `skip` returns true for. Throws on links outside `allowedRoot`, dangling or looping
 * links, and sockets, FIFOs or devices.
 */
export function copyWithoutSymlinks(src: string, dest: string, allowedRoot: string, skip: (path: string) => boolean = () => false): void {
  copyEntryResolvingLinks(src, dest, realpathSync(allowedRoot), new Set(), skip);
}

/** Copies one file or directory (recursively), following links; `ancestors` detects loops. */
function copyEntryResolvingLinks(src: string, dest: string, realRoot: string, ancestors: Set<string>, skip: (path: string) => boolean): void {
  if (skip(src)) return;
  let target: string;
  try {
    target = realpathSync(src);
  } catch (error) {
    throw new Error(`cannot resolve ${src}: ${(error as NodeJS.ErrnoException).code ?? error}`);
  }
  if (lstatSync(src).isSymbolicLink() && !isPathInside(realRoot, target)) {
    throw new Error(`${src} links to ${target}, outside ${realRoot}`);
  }

  const stats = statSync(target);
  if (stats.isFile()) {
    copyFileSync(target, dest);
  } else if (stats.isDirectory()) {
    if (ancestors.has(target)) throw new Error(`${src} links back to its own ancestor ${target}`);
    mkdirSync(dest, { recursive: true });
    const childAncestors = new Set(ancestors).add(target);
    for (const name of readdirSync(src)) {
      copyEntryResolvingLinks(join(src, name), join(dest, name), realRoot, childAncestors, skip);
    }
  } else {
    throw new Error(`unexpected non-regular file ${src}`);
  }
}

/** True when `path` is `dir` or somewhere below it. */
function isPathInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
