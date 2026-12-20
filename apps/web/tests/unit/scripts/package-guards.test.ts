import { describe, expect, it } from 'vitest';
import { findForbiddenPackagePaths } from '../../../scripts/package-guards';

describe('findForbiddenPackagePaths', () => {
  it('flags local drafts, tests, sources and agent files at the package root', () => {
    expect(
      findForbiddenPackagePaths([
        'drafts-later/content/projects/project-two.mdx',
        'tests/fixtures/content/valid/content/projects/alpha.mdx',
        'src/app/projects/page.tsx',
        '.claude/settings.json',
        'server.js',
      ]),
    ).toEqual([
      'drafts-later/content/projects/project-two.mdx',
      'tests/fixtures/content/valid/content/projects/alpha.mdx',
      'src/app/projects/page.tsx',
      '.claude/settings.json',
    ]);
  });

  it('flags the API workspace, as a folder or as its node_modules link, and the link to the site workspace', () => {
    expect(
      findForbiddenPackagePaths([
        'apps/api/dist/main.js',
        'node_modules/mauricio-portfolio-api/package.json',
        'node_modules/mauricio-portfolio-apis/index.js',
        'node_modules/mauricio-portfolio-web/src/app/page.tsx',
      ]),
    ).toEqual(['apps/api/dist/main.js', 'node_modules/mauricio-portfolio-api/package.json', 'node_modules/mauricio-portfolio-web/src/app/page.tsx']);
  });

  it('flags .env files anywhere but not .env-like names', () => {
    expect(findForbiddenPackagePaths(['.env', '.next/.env.local', 'node_modules/x/.envrc', 'public/env.txt'])).toEqual([
      '.env',
      '.next/.env.local',
    ]);
  });

  it('allows the content, the app and dependencies that have their own tests folder', () => {
    expect(
      findForbiddenPackagePaths([
        'content/cv.mdx',
        'content/projects/code-migration.mdx',
        '.next/BUILD_ID',
        'public/cv.pdf',
        'node_modules/zod/tests/index.js',
      ]),
    ).toEqual([]);
  });
});
