import { expect, test, type Page } from '@playwright/test';
import { loadEvalCases } from '../../evals/cases';
import { Category } from '../../src/server/evals/schemas';
import { SEEDED_EVAL_RUNS } from '../../src/server/evals/seed';
import { formatDay, formatMs, formatPercent, formatUsd } from '../../src/shared/eval-format';
import { expectNoA11yViolations } from './helpers/a11y';
import { SEEDED_BASE_URL, TESTING_DEPLOYED_SITE } from './helpers/servers';

// T097 / V15: the Evals page, empty without runs and filled with the sample runs (SEED_EVALS=1).
// Its Cache-Control is checked with every other page in seo-and-caching.spec.ts.

const EMPTY_STATE = 'Results will appear after the first eval run.';
const CHARTS = ['Pass rate per run', 'Average cost per case, per run', 'Latency p50 and p95 per run'];
const GROUP_COUNT = Category.options.length;

const tile = (page: Page, label: string) => page.locator(`dt:text-is("${label}") + dd`);

test.describe('Evals without runs', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/evals');
  });

  test('shows the empty state and no results', async ({ page }) => {
    test.skip(TESTING_DEPLOYED_SITE, 'A deployed site shows its recorded runs, if any.');
    await expect(page.getByRole('heading', { level: 1, name: 'Evals' })).toBeVisible();
    await expect(page.getByText(EMPTY_STATE)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Latest run' })).toHaveCount(0);
    await expect(page.getByRole('img')).toHaveCount(0);
  });

  test('describes the eval set: every group with its case count', async ({ page }) => {
    const table = page.getByRole('table', { name: /Eval groups/ });
    await expect(table.getByRole('row')).toHaveCount(1 + GROUP_COUNT);
    const total = loadEvalCases().length;
    await expect(page.getByText(`${total} cases in ${GROUP_COUNT} groups`)).toBeVisible();
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});

test.describe('Evals with seeded runs', () => {
  test.skip(!SEEDED_BASE_URL, 'Set PLAYWRIGHT_SEEDED_BASE_URL to a fake-mode server with SEED_EVALS=1.');
  test.use({ baseURL: SEEDED_BASE_URL });

  const runs = SEEDED_EVAL_RUNS.map((run) => run.summary);
  const latest = runs.at(-1)!;

  test.beforeEach(async ({ page }) => {
    await page.goto('/evals');
  });

  test('says the runs are sample data, not real results', async ({ page }) => {
    await expect(page.getByText(/Sample data: .* not real results\./)).toBeVisible();
    await expect(page.getByText(EMPTY_STATE)).toHaveCount(0);
  });

  test("shows the latest run's date, model, cases, pass rate, cost and latency", async ({ page }) => {
    await expect(tile(page, 'Date')).toHaveText(formatDay(latest.startedAt));
    await expect(tile(page, 'Model')).toHaveText(latest.model);
    await expect(tile(page, 'Cases')).toHaveText(String(latest.caseCount));
    await expect(tile(page, 'Pass rate')).toHaveText(
      `${formatPercent(latest.passRate)} (${latest.passed}/${latest.caseCount})`,
    );
    await expect(tile(page, 'Average cost per case')).toHaveText(formatUsd(latest.avgCostUsd));
    await expect(tile(page, 'Latency p50 / p95')).toHaveText(
      `${formatMs(latest.latencyMs.total.p50)} / ${formatMs(latest.latencyMs.total.p95)}`,
    );
  });

  // Literal values from seed.ts, so a formatter bug fails here even though the checks above share
  // the page's formatters.
  test('writes the sample numbers the way a visitor reads them', async ({ page }) => {
    await expect(tile(page, 'Average cost per case')).toHaveText('$0.0024');
    await expect(tile(page, 'Latency p50 / p95')).toHaveText('1,900 ms / 3,200 ms');
    const firstRun = page.getByRole('table', { name: 'Pass rate per run, as a table' }).getByRole('row').nth(1);
    await expect(firstRun.getByRole('rowheader')).toHaveText('2026-11-10');
    await expect(firstRun.getByRole('cell').first()).toHaveText('92.5%'); // 37 of 40 cases: seed-1 fails 3 on-topic cases
  });

  test('has the pass-rate, cost and latency charts, each with a data table', async ({ page }) => {
    const dates = runs.map((run) => formatDay(run.startedAt));
    for (const chart of CHARTS) {
      await expect(page.getByRole('img', { name: chart })).toBeVisible();
      const table = page.getByRole('table', { name: `${chart}, as a table` });
      // A header row plus one row per run, oldest first like the chart.
      await expect(table.getByRole('row')).toHaveCount(1 + dates.length);
      await expect(table.getByRole('rowheader')).toHaveText(dates);
    }
    const passRates = page.getByRole('table', { name: 'Pass rate per run, as a table' });
    for (const [i, run] of runs.entries()) {
      await expect(passRates.getByRole('row').nth(1 + i).getByRole('cell')).toHaveText([
        formatPercent(run.passRate),
        `${run.passed}/${run.caseCount}`,
      ]);
    }
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
