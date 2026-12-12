import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyResolved } from '../../../scripts/copy-resolved';

// package-lambda.ts copies Next's standalone output with copyResolved. These tests use real links.
//
// Directory links are made with type 'junction': on Windows a junction needs no privileges (Node
// turns its target into an absolute path); elsewhere the type is ignored and a plain symlink, relative
// or absolute as written, is made. File links need a real symlink, which Windows only allows with
// Developer Mode or admin rights: those tests are skipped there when the OS refuses.
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copy-resolved-'));
  tempDirs.push(dir);
  return dir;
}

const canLinkFiles = (() => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copy-resolved-probe-'));
  writeFileSync(path.join(dir, 'target'), '');
  try {
    symlinkSync('target', path.join(dir, 'link'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A project root with a standalone-like tree under it, plus a sibling directory outside the root. */
function project() {
  const base = tempDir();
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  const src = path.join(root, 'standalone');
  mkdirSync(path.join(src, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(path.join(src, 'node_modules', 'pkg', 'package.json'), '{"name":"pkg","main":"index.js"}');
  writeFileSync(path.join(src, 'node_modules', 'pkg', 'index.js'), 'module.exports = "pkg loaded";');
  mkdirSync(path.join(src, '.next', 'node_modules'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'secret.txt'), 'not for the zip');
  return { root, src, outside, dest: path.join(root, 'out') };
}

const HASHED_NAME = 'pkg-bb3b2464';

/** Every entry under dir (directories end in /); fails the test on any link. */
function tree(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const rel = `${prefix}${name}`;
    const stats = lstatSync(full);
    expect(stats.isSymbolicLink(), `${rel} is a link`).toBe(false);
    return stats.isDirectory() ? [`${rel}/`, ...tree(full, `${rel}/`)] : [rel];
  });
}

describe('copyResolved', () => {
  it('copies regular files and directories as they are', () => {
    const { root, src, dest } = project();
    copyResolved(src, dest, root);
    expect(tree(dest).sort()).toEqual(
      ['.next/', '.next/node_modules/', 'node_modules/', 'node_modules/pkg/', 'node_modules/pkg/index.js', 'node_modules/pkg/package.json'].sort(),
    );
  });

  it('replaces a relative directory link with the package, which then loads by name from .next (the Next case)', () => {
    const { root, src, dest } = project();
    symlinkSync('../../node_modules/pkg', path.join(src, '.next', 'node_modules', HASHED_NAME), 'junction');
    copyResolved(src, dest, root);
    expect(tree(path.join(dest, '.next', 'node_modules', HASHED_NAME)).sort()).toEqual(['index.js', 'package.json']);
    // Turbopack's server chunks under .next/server require the package by its hashed name.
    const fromChunk = createRequire(path.join(dest, '.next', 'server', 'chunk.js'));
    expect(fromChunk.resolve(HASHED_NAME)).toBe(path.join(dest, '.next', 'node_modules', HASHED_NAME, 'index.js'));
    expect(fromChunk(HASHED_NAME)).toBe('pkg loaded');
  });

  it('replaces an absolute directory link with the directory', () => {
    const { root, src, dest } = project();
    symlinkSync(path.join(src, 'node_modules', 'pkg'), path.join(src, '.next', 'node_modules', 'abs'), 'junction');
    copyResolved(src, dest, root);
    expect(tree(path.join(dest, '.next', 'node_modules', 'abs')).sort()).toEqual(['index.js', 'package.json']);
  });

  it.skipIf(!canLinkFiles)('replaces relative and absolute file links with the file', () => {
    const { root, src, dest } = project();
    symlinkSync('../node_modules/pkg/index.js', path.join(src, '.next', 'relative.js'), 'file');
    symlinkSync(path.join(src, 'node_modules', 'pkg', 'index.js'), path.join(src, '.next', 'absolute.js'), 'file');
    copyResolved(src, dest, root);
    tree(dest); // asserts that no entry is a link
    for (const name of ['relative.js', 'absolute.js']) {
      expect(readFileSync(path.join(dest, '.next', name), 'utf8')).toBe('module.exports = "pkg loaded";');
    }
  });

  it('refuses a directory link that leaves the project root', () => {
    const { root, src, dest, outside } = project();
    symlinkSync(outside, path.join(src, 'escape'), 'junction');
    expect(() => copyResolved(src, dest, root)).toThrow(/outside/);
  });

  it.skipIf(!canLinkFiles)('refuses a file link that leaves the project root', () => {
    const { root, src, dest, outside } = project();
    symlinkSync(path.join(outside, 'secret.txt'), path.join(src, 'secret.txt'), 'file');
    expect(() => copyResolved(src, dest, root)).toThrow(/outside/);
  });

  it('refuses a directory that contains itself through a link', () => {
    const { root, src, dest } = project();
    symlinkSync('..', path.join(src, '.next', 'loop'), 'junction');
    expect(() => copyResolved(src, dest, root)).toThrow(/ancestor/);
  });

  it.skipIf(!canLinkFiles)('refuses a link that points to itself', () => {
    const { root, src, dest } = project();
    symlinkSync('self', path.join(src, 'self'), 'file');
    expect(() => copyResolved(src, dest, root)).toThrow(/cannot resolve/);
  });

  it.skipIf(!canLinkFiles)('refuses a dangling link', () => {
    const { root, src, dest } = project();
    symlinkSync('missing', path.join(src, 'dangling'), 'file');
    expect(() => copyResolved(src, dest, root)).toThrow(/cannot resolve/);
  });
});
