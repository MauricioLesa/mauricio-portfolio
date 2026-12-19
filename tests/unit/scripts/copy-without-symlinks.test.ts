import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyWithoutSymlinks } from '../../../scripts/copy-without-symlinks';

const tempDirs: string[] = [];

/** Creates a temp directory that afterEach removes. */
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copy-without-symlinks-'));
  tempDirs.push(dir);
  return dir;
}

// Windows refuses file symlinks without Developer Mode; directory links use 'junction' instead.
/** True when this OS lets the process create file symlinks. */
const canLinkFiles = (() => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'copy-without-symlinks-probe-'));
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

const PKG_SOURCE = 'module.exports = "pkg loaded";';

/** Creates a project root with a standalone-like tree, and a sibling folder outside the root. */
function createProjectFixture() {
  const base = makeTempDir();
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  const src = path.join(root, 'standalone');
  mkdirSync(path.join(src, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(path.join(src, 'node_modules', 'pkg', 'package.json'), '{"name":"pkg","main":"index.js"}');
  writeFileSync(path.join(src, 'node_modules', 'pkg', 'index.js'), PKG_SOURCE);
  mkdirSync(path.join(src, '.next', 'node_modules'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'secret.txt'), 'not for the zip');
  return { root, src, outside, dest: path.join(root, 'out') };
}

const HASHED_PACKAGE_NAME = 'pkg-bb3b2464';

/** Lists entries under `dir` (folders end in /); fails the test if any entry is a link. */
function listEntriesExpectingNoLinks(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const rel = `${prefix}${name}`;
    const stats = lstatSync(full);
    expect(stats.isSymbolicLink(), `${rel} is a link`).toBe(false);
    return stats.isDirectory() ? [`${rel}/`, ...listEntriesExpectingNoLinks(full, `${rel}/`)] : [rel];
  });
}

describe('copyWithoutSymlinks', () => {
  it('copies regular files and directories as they are', () => {
    const { root, src, dest } = createProjectFixture();
    copyWithoutSymlinks(src, dest, root);
    expect(listEntriesExpectingNoLinks(dest).sort()).toEqual(
      ['.next/', '.next/node_modules/', 'node_modules/', 'node_modules/pkg/', 'node_modules/pkg/index.js', 'node_modules/pkg/package.json'].sort(),
    );
  });

  it('leaves out the paths skip returns true for', () => {
    const { root, src, dest } = createProjectFixture();
    copyWithoutSymlinks(src, dest, root, (source) => source === path.join(src, 'node_modules'));
    expect(listEntriesExpectingNoLinks(dest).sort()).toEqual(['.next/', '.next/node_modules/']);
  });

  it('replaces a relative directory link so .next/server loads the package by its hashed name', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync('../../node_modules/pkg', path.join(src, '.next', 'node_modules', HASHED_PACKAGE_NAME), 'junction');
    copyWithoutSymlinks(src, dest, root);
    expect(listEntriesExpectingNoLinks(path.join(dest, '.next', 'node_modules', HASHED_PACKAGE_NAME)).sort()).toEqual(['index.js', 'package.json']);
    // Turbopack's server chunks under .next/server require the package by its hashed name.
    const fromChunk = createRequire(path.join(dest, '.next', 'server', 'chunk.js'));
    expect(fromChunk.resolve(HASHED_PACKAGE_NAME)).toBe(path.join(dest, '.next', 'node_modules', HASHED_PACKAGE_NAME, 'index.js'));
    expect(fromChunk(HASHED_PACKAGE_NAME)).toBe('pkg loaded');
  });

  it('replaces an absolute directory link with the directory', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync(path.join(src, 'node_modules', 'pkg'), path.join(src, '.next', 'node_modules', 'abs'), 'junction');
    copyWithoutSymlinks(src, dest, root);
    expect(listEntriesExpectingNoLinks(path.join(dest, '.next', 'node_modules', 'abs')).sort()).toEqual(['index.js', 'package.json']);
  });

  it.skipIf(!canLinkFiles)('replaces relative and absolute file links with the file', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync('../node_modules/pkg/index.js', path.join(src, '.next', 'relative.js'), 'file');
    symlinkSync(path.join(src, 'node_modules', 'pkg', 'index.js'), path.join(src, '.next', 'absolute.js'), 'file');
    copyWithoutSymlinks(src, dest, root);
    listEntriesExpectingNoLinks(dest);
    for (const name of ['relative.js', 'absolute.js']) {
      expect(readFileSync(path.join(dest, '.next', name), 'utf8')).toBe(PKG_SOURCE);
    }
  });

  it('refuses a directory link that leaves the project root', () => {
    const { root, src, dest, outside } = createProjectFixture();
    symlinkSync(outside, path.join(src, 'escape'), 'junction');
    expect(() => copyWithoutSymlinks(src, dest, root)).toThrow(/outside/);
  });

  it.skipIf(!canLinkFiles)('refuses a file link that leaves the project root', () => {
    const { root, src, dest, outside } = createProjectFixture();
    symlinkSync(path.join(outside, 'secret.txt'), path.join(src, 'secret.txt'), 'file');
    expect(() => copyWithoutSymlinks(src, dest, root)).toThrow(/outside/);
  });

  it('refuses a directory that contains itself through a link', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync('..', path.join(src, '.next', 'loop'), 'junction');
    expect(() => copyWithoutSymlinks(src, dest, root)).toThrow(/ancestor/);
  });

  it.skipIf(!canLinkFiles)('refuses a link that points to itself', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync('self', path.join(src, 'self'), 'file');
    expect(() => copyWithoutSymlinks(src, dest, root)).toThrow(/cannot resolve/);
  });

  it.skipIf(!canLinkFiles)('refuses a dangling link', () => {
    const { root, src, dest } = createProjectFixture();
    symlinkSync('missing', path.join(src, 'dangling'), 'file');
    expect(() => copyWithoutSymlinks(src, dest, root)).toThrow(/cannot resolve/);
  });
});
