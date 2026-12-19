import { describe, expect, it } from 'vitest';
import {
  findDisallowedApiPackagePaths,
  findPackagePathClashes,
  packagePathOf,
  productionDependencyPaths,
  type LockEntry,
} from '../../../scripts/api-package-paths';

describe('productionDependencyPaths', () => {
  const base: Record<string, LockEntry> = {
    api: { dependencies: { a: '1' } },
    'node_modules/mauricio-portfolio-api': { link: true },
    'node_modules/a': { dependencies: { b: '1', c: '1' }, optionalDependencies: { gone: '1' } },
    'node_modules/b': {},
    // a's own copy of c wins over the hoisted one, as Node resolves it.
    'node_modules/a/node_modules/c': { peerDependencies: { d: '1', e: '1' }, peerDependenciesMeta: { e: { optional: true } } },
    'node_modules/c': {},
    'node_modules/d': {},
    'node_modules/e': {},
    'node_modules/dev-only': {},
  };

  it('follows dependencies the way Node resolves them, with required peers but no optional ones', () => {
    expect(productionDependencyPaths(base, 'api')).toEqual([
      'node_modules/a',
      'node_modules/a/node_modules/c',
      'node_modules/b',
      'node_modules/d',
    ]);
  });

  it('prefers the workspace’s own node_modules', () => {
    expect(productionDependencyPaths({ ...base, 'api/node_modules/a': {} }, 'api')).toEqual(['api/node_modules/a']);
  });

  it('fails when a required package is missing', () => {
    const withoutB = Object.fromEntries(Object.entries(base).filter(([path]) => path !== 'node_modules/b'));
    expect(() => productionDependencyPaths(withoutB, 'api')).toThrow(/b \(needed by node_modules\/a\)/);
  });

  it('fails on a package with an install script', () => {
    expect(() => productionDependencyPaths({ ...base, 'node_modules/b': { hasInstallScript: true } }, 'api')).toThrow(/install script/);
  });
});

describe('packagePathOf', () => {
  it('puts the workspace’s own and the hoisted node_modules at the package root', () => {
    expect(packagePathOf('api/node_modules/zod', 'api')).toBe('node_modules/zod');
    expect(packagePathOf('node_modules/a/node_modules/c', 'api')).toBe('node_modules/a/node_modules/c');
  });
});

describe('findPackagePathClashes', () => {
  it('finds the API’s own copy and the hoisted copy of the same package', () => {
    expect(findPackagePathClashes(['api/node_modules/zod', 'node_modules/zod', 'node_modules/jose'], 'api')).toEqual(['node_modules/zod']);
    expect(findPackagePathClashes(['api/node_modules/zod', 'node_modules/jose'], 'api')).toEqual([]);
  });
});

describe('findDisallowedApiPackagePaths', () => {
  it('allows only run.sh, package.json, dist/ and node_modules/', () => {
    expect(
      findDisallowedApiPackagePaths([
        'run.sh',
        'package.json',
        'dist/main.js',
        'node_modules/zod/index.js',
        'src/main.ts',
        'test/app.test.ts',
        'tsconfig.json',
        'distx/a.js',
      ]),
    ).toEqual(['src/main.ts', 'test/app.test.ts', 'tsconfig.json', 'distx/a.js']);
  });

  it('refuses .env files anywhere', () => {
    expect(findDisallowedApiPackagePaths(['.env', 'dist/.env.local', 'node_modules/x/.env'])).toEqual([
      '.env',
      'dist/.env.local',
      'node_modules/x/.env',
    ]);
  });
});
