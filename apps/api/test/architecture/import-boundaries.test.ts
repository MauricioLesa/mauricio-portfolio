import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const apiRoot = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: apiRoot });

/** Lints one import line as if it were in the given file and returns the restricted-import errors. */
async function importErrors(filePath: string, importPath: string): Promise<number> {
  const [result] = await eslint.lintText(`import { x } from '${importPath}';\nexport const y = x;\n`, { filePath });
  return result!.messages.filter((message) => message.ruleId === 'no-restricted-imports').length;
}

// ESLint loads its config and parser on the first lint, which can pass the 5 s test timeout while the rest of
// the suite runs in parallel; one warm-up lint here keeps that load out of the first test.
beforeAll(async () => {
  await eslint.lintText('export {};\n', { filePath: 'src/auth/domain/session.ts' });
}, 60_000);

describe('domain/ import boundaries', () => {
  const file = 'src/auth/domain/session.ts';

  it.each(['./permissions.js', '../../shared/domain/ids.js'])('allows %s', async (path) => {
    expect(await importErrors(file, path)).toBe(0);
  });

  it.each([
    '@nestjs/common',
    'drizzle-orm',
    'jose',
    '@aws-sdk/dsql-signer',
    'node:crypto',
    'zod',
    '../application/sign-out.js',
    '../adapters/outbound/db/schema.js',
    '../../platform/logging/logger.js',
    '../../config/config.js',
    '../../shared/adapters/system-clock.js',
    '../../kanban/domain/card.js',
    './../application/x.js',
    '../domain/../adapters/x.js',
  ])('rejects %s', async (path) => {
    expect(await importErrors(file, path)).toBeGreaterThan(0);
  });
});

describe('application/ import boundaries', () => {
  const useCase = 'src/auth/application/sign-out.ts';
  const port = 'src/auth/application/ports/session-store.ts';

  it.each([
    [useCase, './ports/session-store.js'],
    [useCase, '../domain/session.js'],
    [useCase, '../../shared/domain/ids.js'],
    [useCase, '../../shared/application/ports/clock.js'],
    [port, '../../domain/session.js'],
    [port, '../../../shared/domain/ids.js'],
  ])('%s allows %s', async (file, path) => {
    expect(await importErrors(file, path)).toBe(0);
  });

  it.each([
    '@nestjs/common',
    'express',
    'pg',
    'node:http',
    '../adapters/inbound/http/auth.controller.js',
    '../../platform/http/error.filter.js',
    '../../config/config.js',
    '../../shared/adapters/crypto-random-source.js',
    '../../kanban/application/move-card.js',
    '../../kanban/domain/card.js',
    './../adapters/x.js',
    '../../shared/domain/../adapters/x.js',
  ])('rejects %s', async (path) => {
    expect(await importErrors(useCase, path)).toBeGreaterThan(0);
  });
});
