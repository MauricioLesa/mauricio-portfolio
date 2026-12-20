import path from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// T004: the import boundaries in eslint.config.mjs, checked by linting small snippets as if they
// lived at a given path. The files don't need to exist.
const eslint = new ESLint({ cwd: process.cwd() });

async function ruleIds(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(process.cwd(), file) });
  return result!.messages.map((m) => m.ruleId ?? 'fatal');
}

describe('eslint import boundaries', () => {
  // The first lint loads the Next.js and TypeScript configs, which takes several seconds.
  beforeAll(() => ruleIds('src/app/warm-up.ts', 'export {};\n'), 60_000);

  it.each(['next/server', 'react', 'react-dom'])('(a) src/server/** may not import %s', async (mod) => {
    expect(await ruleIds('src/server/assistant/x.ts', `import * as m from '${mod}';\nvoid m;\n`)).toContain(
      'no-restricted-imports',
    );
  });

  it.each(['node:fs', 'fs/promises', 'gray-matter', '../../content/cv.mdx'])(
    '(b) app code outside src/server/content may not import %s',
    async (mod) => {
      for (const file of ['src/app/x.tsx', 'src/components/x.tsx', 'src/server/assistant/x.ts']) {
        expect(await ruleIds(file, `import * as m from '${mod}';\nvoid m;\n`)).toContain('no-restricted-imports');
      }
    },
  );

  it('(b) the content module may read files, and app code may import the content module', async () => {
    expect(await ruleIds('src/server/content/x.ts', "import * as fs from 'node:fs';\nvoid fs;\n")).toEqual([]);
    expect(await ruleIds('src/app/x.tsx', "import { getCv } from '@/server/content';\nvoid getCv;\n")).toEqual([]);
  });

  it('(a) still applies inside the content module', async () => {
    expect(await ruleIds('src/server/content/x.ts', "import * as r from 'react';\nvoid r;\n")).toContain(
      'no-restricted-imports',
    );
  });

  it('(c) bans @ts-ignore and a bare @ts-expect-error', async () => {
    expect(await ruleIds('src/app/x.ts', '// @ts-ignore\nexport const a: number = 1;\n')).toContain(
      '@typescript-eslint/ban-ts-comment',
    );
    expect(await ruleIds('src/app/x.ts', '// @ts-expect-error\nexport const a: number = "1";\n')).toContain(
      '@typescript-eslint/ban-ts-comment',
    );
  });
});
