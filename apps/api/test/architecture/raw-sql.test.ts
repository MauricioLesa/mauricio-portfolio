import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) });

/** The raw-SQL errors ESLint reports for `code` placed in `filePath`. */
async function rawSqlErrors(filePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter((message) => message.ruleId === 'no-restricted-syntax').length;
}

beforeAll(async () => {
  await eslint.lintText('export {};\n', { filePath: 'src/auth/adapters/outbound/db/drizzle-session-store.ts' });
}, 60_000);

describe('raw SQL (SR-09)', () => {
  const service = 'src/auth/adapters/outbound/db/drizzle-session-store.ts';

  it.each([
    ['sql.raw', 'declare const sql: { raw(s: string): unknown };\nexport const q = (v: string) => sql.raw(v);\n'],
    ['a query string with a value in it', 'declare const db: { query(s: string): unknown };\nexport const q = (v: string) => db.query(`SELECT ${v}`);\n'],
    ['a query string joined with a value', 'declare const db: { execute(s: string): unknown };\nexport const q = (v: string) => db.execute("SELECT " + v);\n'],
  ])('rejects %s outside the migrations', async (_case, code) => {
    expect(await rawSqlErrors(service, code)).toBe(1);
  });

  it('allows parameters and drizzle\u2019s sql template', async () => {
    const code = 'declare const db: { query(s: string, p: unknown[]): unknown; execute(s: unknown): unknown };\ndeclare const sql: (s: TemplateStringsArray, ...v: unknown[]) => unknown;\nexport const q = (v: string) => [db.query(\'SELECT $1\', [v]), db.execute(sql`SELECT ${v}`)];\n';
    expect(await rawSqlErrors(service, code)).toBe(0);
  });

  it('allows sql.raw in the migration steps', async () => {
    expect(await rawSqlErrors('src/platform/db/migrations/steps.ts', 'declare const sql: { raw(s: string): unknown };\nexport const q = sql.raw(\'SELECT 1\');\n')).toBe(0);
  });
});
