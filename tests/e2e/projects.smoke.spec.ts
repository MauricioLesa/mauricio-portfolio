import { expect, test } from '@playwright/test';
import { getProjects } from '../../src/server/content';
import { expectNoA11yViolations } from './helpers/a11y';
import { caseStudyHref } from './helpers/paths';

// T039 / FR-001: the Projects list shows every project, each linking to its case study.
test.describe('Projects list', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/projects');
  });

  test('lists every project as a card linking to its case study', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
    const projects = await getProjects();
    expect(projects.length, 'projects in content').toBeGreaterThanOrEqual(1);
    const cards = page.getByRole('main').getByRole('article');
    await expect(cards).toHaveCount(projects.length);
    const hrefs = await cards.getByRole('heading').getByRole('link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect([...hrefs].sort()).toEqual(projects.map((p) => caseStudyHref(p.slug)).sort());
    for (const card of await cards.all()) {
      const link = card.getByRole('heading').getByRole('link');
      await expect(link).toHaveAttribute('href', /^\/projects\/[a-z0-9-]+$/);
      await expect(link).not.toBeEmpty();
    }
  });

  test('marks Projects as the current page in the menu', async ({ page }) => {
    // The menu renders a desktop list and a mobile list (only one is displayed), so check every match.
    const current = page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]');
    const labels = (await current.allTextContents()).map((t) => t.trim());
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels)).toEqual(new Set(['Projects']));
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
