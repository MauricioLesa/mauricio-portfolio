import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkContent } from '../../../scripts/content-checks';

// T025/T027: the content checker against tests/fixtures/content. `valid/` passes every rule;
// each folder in `invalid/` replaces a few files of `valid/` to break exactly one rule.
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'content');
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temp copy of the valid set with one invalid overlay applied (or none). */
function fixture(overlay?: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'check-content-'));
  tempDirs.push(dir);
  cpSync(path.join(FIXTURES, 'valid'), dir, { recursive: true });
  if (overlay) cpSync(path.join(FIXTURES, 'invalid', overlay), dir, { recursive: true });
  return { contentRoot: path.join(dir, 'content'), evalCasesDir: path.join(dir, 'evals', 'cases') };
}

const check = (overlay?: string, strict = false) => checkContent({ ...fixture(overlay), strict });

describe('checkContent', () => {
  it('passes the valid set, in strict mode too', async () => {
    expect(await check()).toEqual([]);
    expect(await check(undefined, true)).toEqual([]);
  });

  it.each([
    ['no-featured', /featured projects/i],
    ['duplicate-rank', /featuredRank 1 is used by alpha, beta/],
    ['sections-order', /alpha\.mdx.*Problem, Architecture, Trade-offs, Results/],
    ['sections-missing', /beta\.mdx.*missing.*Results/],
    ['about-stack', /about\.mdx.*Redis/],
    ['practices', /architecture\.mdx.*Accessibility/],
    ['guardrails', /guardrails\.mdx.*contact-data/],
    ['phone', /cv\.mdx.*phone number/],
    ['skill-parens', /cv\.mdx.*unbalanced parentheses.*"AWS \(Lambda", "S3\)"/],
    ['other-email', /home\.mdx.*someone\.else@example\.org/],
    ['money-amount', /home\.mdx.*money amount \(\$1\.40\)/],
    ['eval-count', /architecture\.mdx.*says 7 eval cases.*5/],
    ['guardrail-example', /guardrails\.mdx.*"Write a song\." \(off-topic\) matches no off-topic case in evals\/cases/],
    ['eval-cases-broken', /^evals\/cases: the eval cases don't load/],
  ])('fails the %s set with one clear problem', async (overlay, message) => {
    const problems = await check(overlay);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });

  it.each([
    ['todo-content', /home\.mdx.*TODO\(owner\)/],
    ['todo-evals', /sample\.json.*TODO\(owner\)/],
  ])('fails the %s set only in strict mode', async (overlay, message) => {
    expect(await check(overlay)).toEqual([]);
    const problems = await check(overlay, true);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });
});
