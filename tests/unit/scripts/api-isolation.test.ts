import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findApiPaths } from '../../../scripts/api-isolation';

const root = path.resolve('/repo');

describe('findApiPaths', () => {
  it('finds files of the API workspace and of its node_modules link, absolute or relative', () => {
    expect(
      findApiPaths([path.join(root, 'api', 'src', 'main.ts'), 'node_modules/mauricio-portfolio-api/dist/main.js', 'api'], root),
    ).toHaveLength(3);
  });

  it('keeps site files, including names that only start with "api"', () => {
    expect(
      findApiPaths([path.join(root, 'src', 'app', 'api', 'chat', 'route.ts'), 'api-notes.md', 'node_modules/next/dist/api/index.js'], root),
    ).toEqual([]);
  });
});
