import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadEvalCases } from '../evals/cases';
import type { EvalCase } from '../src/server/evals/schemas';
import { ContentError, createContent, MAX_FEATURED_PROJECTS, type Content, type Project } from '../src/server/content';
import { findEmails, findPhoneNumber } from '../src/shared/contact-patterns';
import { findMoneyAmounts } from '../src/shared/money-amounts';
import { GUARDRAIL_CATEGORY_IDS, PAGE_NAMES, REQUIRED_PRACTICES } from '../src/server/content/schemas';

// T025: the content rules the zod schemas can't express on their own, because they span several
// files or look at the MDX body. Each problem is one line naming the file.

export interface CheckOptions {
  contentRoot: string;
  evalCasesDir: string;
  /** Also fail while any `TODO(owner)` marker remains (release check). */
  strict: boolean;
}

/** Case-study sections, in the order they must appear as H2s (FR-004). Other H2s may sit between. */
export const CASE_STUDY_SECTIONS = ['Problem', 'Architecture', 'Trade-offs', 'Results'] as const;

const TODO_MARKER = 'TODO(owner)';
/**
 * How problems name the eval folder. Not rel(evalCasesDir): that folder need not sit next to the
 * content root (tests use a temp copy), so a relative path could come out as ../../...
 */
const EVAL_CASES_LABEL = 'evals/cases';
/** Build output inside content/ (gitignored); not content anyone wrote. */
const GENERATED_DIR = '.generated';
// A number of eval cases stated in prose: "38 eval cases", "an eval suite of 38 cases",
// "evals (38 cases". Other numbers are left alone.
const EVAL_COUNT = /\beval(?:s|\s+suite)?\b[^.\n\d]{0,20}?(\d+)\s+cases\b|\b(\d+)\s+eval\s+cases\b/gi;

/** Shared by the checks: where problems go, and how files are named in them. */
interface Context {
  content: Content;
  problems: string[];
  /** A path relative to the repo root (the parent of the content root), with forward slashes. */
  rel: (file: string) => string;
  /** Runs one check; a schema error becomes a problem instead of stopping the other checks. */
  attempt: (run: () => Promise<void>) => Promise<void>;
}

export async function checkContent({ contentRoot, evalCasesDir, strict }: CheckOptions): Promise<string[]> {
  const problems: string[] = [];
  const base = path.dirname(contentRoot);
  const rel = (file: string) => path.relative(base, file).split(path.sep).join('/');
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      if (!(error instanceof ContentError)) throw error;
      const issues = error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
      problems.push(`${rel(error.file)}: ${error.reason}${issues.length ? ` (${issues.join('; ')})` : ''}`);
    }
  };
  const ctx: Context = { content: createContent(contentRoot), problems, rel, attempt };

  const evalCases = loadEvalCasesOrReport(ctx, evalCasesDir);
  await checkProjects(ctx, path.join(contentRoot, 'projects'));
  await checkPages(ctx, contentRoot);
  await checkCvSkills(ctx, contentRoot);
  // The checks that compare content with the eval cases need them to load first.
  if (evalCases) await checkGuardrailExamples(ctx, contentRoot, evalCases);
  await checkRawText(ctx, contentRoot, evalCases?.length, strict);
  if (strict) checkEvalTodos(ctx, evalCasesDir);
  return problems;
}

/** The eval cases, or undefined after reporting why they don't load (bad JSON, schema, duplicate id). */
function loadEvalCasesOrReport({ problems }: Context, evalCasesDir: string): EvalCase[] | undefined {
  try {
    return loadEvalCases(evalCasesDir);
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    problems.push(`${EVAL_CASES_LABEL}: the eval cases don't load (${reason})`);
    return undefined;
  }
}

/** 1 to MAX_FEATURED_PROJECTS featured with unique ranks (FR-002), and the case-study sections (FR-004). */
async function checkProjects({ content, problems, rel, attempt }: Context, projectsDir: string) {
  await attempt(async () => {
    const slugs = await content.getProjectSlugs();
    const projects = (await Promise.all(slugs.map((slug) => content.getProject(slug)))).filter((p): p is Project => p !== null);
    const featured = projects.filter((p) => p.featured);
    if (featured.length < 1 || featured.length > MAX_FEATURED_PROJECTS) {
      problems.push(`${rel(projectsDir)}: expected 1 to ${MAX_FEATURED_PROJECTS} featured projects, found ${featured.length}`);
    }
    for (const [rank, sharing] of Map.groupBy(featured, (p) => p.featuredRank)) {
      if (sharing.length > 1) {
        problems.push(`${rel(projectsDir)}: featuredRank ${rank} is used by ${sharing.map((p) => p.slug).sort().join(', ')}`);
      }
    }
    for (const project of projects) {
      const problem = caseStudyProblem(project.body);
      if (problem) problems.push(`${rel(path.join(projectsDir, `${project.slug}.mdx`))}: ${problem}`);
    }
  });
}

/** Every page against its schema (the about stack, FR-003, is in the schema), then FR-024 and FR-022. */
async function checkPages({ content, problems, rel, attempt }: Context, contentRoot: string) {
  const pageFile = (name: string) => rel(path.join(contentRoot, 'pages', `${name}.mdx`));
  for (const name of PAGE_NAMES) {
    await attempt(async () => {
      await content.getPage(name);
    });
  }

  await attempt(async () => {
    const names = new Set((await content.getPage('architecture')).practices.map((p) => p.name.toLowerCase()));
    const missing = REQUIRED_PRACTICES.filter((name) => !names.has(name.toLowerCase()));
    if (missing.length) problems.push(`${pageFile('architecture')}: missing practices (FR-024): ${missing.join(', ')}`);
  });

  await attempt(async () => {
    const ids = new Set((await content.getPage('guardrails')).categories.map((c) => c.id));
    const missing = GUARDRAIL_CATEGORY_IDS.filter((id) => !ids.has(id));
    if (missing.length) problems.push(`${pageFile('guardrails')}: missing categories (FR-022): ${missing.join(', ')}`);
  });
}

/**
 * The CV against its schema, then its skill items: an unquoted YAML flow list splits
 * "AWS (Lambda, S3)" into "AWS (Lambda" and "S3)", so unbalanced parentheses mean a missing quote.
 */
async function checkCvSkills({ content, problems, rel, attempt }: Context, contentRoot: string) {
  const cvFile = rel(path.join(contentRoot, 'cv.mdx'));
  await attempt(async () => {
    for (const { group, items } of (await content.getCv()).skills) {
      const broken = items.filter((item) => !parensBalanced(item));
      if (broken.length) {
        problems.push(
          `${cvFile}: skills in ${group} have unbalanced parentheses (${broken.map((item) => `"${item}"`).join(', ')}); ` +
            'an unquoted comma inside parentheses splits the item, so wrap it in double quotes: "AWS (Lambda, S3)"',
        );
      }
    }
  });
}

/**
 * Each guardrail example's prompt must be, word for word, the message of an eval case in the same
 * category (T089), so the page only shows prompts the evals actually test. Responses aren't checked.
 */
async function checkGuardrailExamples({ content, problems, rel, attempt }: Context, contentRoot: string, evalCases: EvalCase[]) {
  const file = rel(path.join(contentRoot, 'pages', 'guardrails.mdx'));
  await attempt(async () => {
    for (const category of (await content.getPage('guardrails')).categories) {
      const prompts = new Set(evalCases.filter((c) => c.category === category.id).map((c) => c.message));
      for (const example of category.examples) {
        if (!prompts.has(example.prompt)) {
          problems.push(`${file}: example "${example.prompt}" (${category.id}) matches no ${category.id} case in ${EVAL_CASES_LABEL}`);
        }
      }
    }
  });
}

/** The raw text of every content file: contact data (FR-005), money amounts, stated eval counts (when the cases load), TODO markers. */
async function checkRawText(
  { content, problems, rel, attempt }: Context,
  contentRoot: string,
  evalCaseCount: number | undefined,
  strict: boolean,
) {
  let publicEmail: string | undefined;
  await attempt(async () => {
    publicEmail = (await content.getPublicEmail()).toLowerCase();
  });

  for (const file of filesUnder(contentRoot, '.mdx')) {
    const text = readFileSync(file, 'utf8');
    if (findPhoneNumber(text)) problems.push(`${rel(file)}: contains what looks like a phone number (FR-005)`);
    const amounts = findMoneyAmounts(text);
    if (amounts.length) {
      problems.push(`${rel(file)}: states a money amount (${amounts.join(', ')}); describe limits and costs without amounts`);
    }
    for (const email of findEmails(text)) {
      if (publicEmail && email.toLowerCase() !== publicEmail) {
        problems.push(`${rel(file)}: contains ${email}; the only email allowed is the public one (FR-005)`);
      }
    }
    for (const match of evalCaseCount === undefined ? [] : text.matchAll(EVAL_COUNT)) {
      const stated = Number(match[1] ?? match[2]);
      if (stated !== evalCaseCount) {
        problems.push(`${rel(file)}: says ${stated} eval cases, but ${EVAL_CASES_LABEL} has ${evalCaseCount}`);
      }
    }
    if (strict && text.includes(TODO_MARKER)) problems.push(`${rel(file)}: still has a ${TODO_MARKER} marker`);
  }
}

/** Placeholder eval cases must not ship (strict mode only). */
function checkEvalTodos({ problems }: Context, evalCasesDir: string) {
  for (const file of filesUnder(evalCasesDir, '.json')) {
    if (readFileSync(file, 'utf8').includes(TODO_MARKER)) {
      problems.push(`${EVAL_CASES_LABEL}/${path.relative(evalCasesDir, file).split(path.sep).join('/')}: still has a ${TODO_MARKER} marker`);
    }
  }
}

/** Why a case study's H2s don't follow CASE_STUDY_SECTIONS, or null when they do. */
export function caseStudyProblem(body: string): string | null {
  const headings = body
    .split(/\r?\n/)
    .filter((line) => line.startsWith('## '))
    .map((line) => line.slice(3).trim());
  const missing = CASE_STUDY_SECTIONS.filter((s) => !headings.includes(s));
  if (missing.length) return `missing case-study sections: ${missing.join(', ')}`;
  const order = headings.filter((h): h is (typeof CASE_STUDY_SECTIONS)[number] =>
    (CASE_STUDY_SECTIONS as readonly string[]).includes(h),
  );
  if (order.join() !== CASE_STUDY_SECTIONS.join()) {
    return `case-study sections must be in the order ${CASE_STUDY_SECTIONS.join(', ')} (found ${order.join(', ')})`;
  }
  return null;
}

/** True when every "(" closes and no ")" comes before its "(". */
function parensBalanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/** Files with one extension under a directory, recursively, skipping generated output. */
function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !path.relative(dir, file).split(path.sep).includes(GENERATED_DIR))
    .sort();
}
