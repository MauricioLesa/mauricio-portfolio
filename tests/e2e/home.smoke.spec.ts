import { expect, test } from '@playwright/test';
import { getFeaturedProjects, MAX_FEATURED_PROJECTS } from '../../src/server/content';
import { expectNoA11yViolations } from './helpers/a11y';
import { caseStudyHref } from './helpers/paths';

// V1 / FR-002: one-liner, the featured projects, "Contact me" and "Download CV". FR-002 allows 1 to
// MAX_FEATURED_PROJECTS featured projects (changed from exactly 3 on 2026-11-29), so the expected
// cards come from the content the site is built from.

/** The featured projects' case-study links in rank order; fails unless there are 1 to MAX_FEATURED_PROJECTS. */
async function featuredHrefs(): Promise<string[]> {
  const featured = await getFeaturedProjects();
  expect(featured.length, 'featured projects in content').toBeGreaterThanOrEqual(1);
  expect(featured.length, 'featured projects in content').toBeLessThanOrEqual(MAX_FEATURED_PROJECTS);
  return featured.map((p) => caseStudyHref(p.slug));
}

test.describe('Home', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('shows the one-liner, every featured project and both actions', async ({ page }) => {
    const expected = await featuredHrefs();
    await expect(page.getByTestId('one-liner')).not.toBeEmpty();
    const featured = page.getByRole('region', { name: 'Featured projects' });
    await expect(featured.getByRole('article')).toHaveCount(expected.length);
    const links = featured.getByRole('article').getByRole('heading').getByRole('link');
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(expected);
    await expect(page.getByRole('link', { name: 'Contact me' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download CV' })).toBeVisible();
  });

  test('fits the key content in a 1366x768 viewport without scrolling', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'V1 is defined for the 1366x768 desktop viewport');
    const full = { ratio: 1 };
    await expect(page.getByTestId('one-liner')).toBeInViewport(full);
    const cards = page.getByRole('region', { name: 'Featured projects' }).getByRole('article');
    for (const card of await cards.all()) {
      await expect(card).toBeInViewport(full);
    }
    await expect(page.getByRole('link', { name: 'Contact me' })).toBeInViewport(full);
    await expect(page.getByRole('link', { name: 'Download CV' })).toBeInViewport(full);
  });

  test('every project card is reachable with the Tab key', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Tab order is checked in Chromium');
    const expected = await featuredHrefs();
    const cardLinks = page.getByRole('region', { name: 'Featured projects' }).getByRole('link');
    const shown = await cardLinks.evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).getAttribute('href')));
    expect([...shown].sort()).toEqual([...expected].sort()); // one link per card, no extras

    const reached = new Set<string>();
    for (let i = 0; i < 40 && reached.size < expected.length; i++) {
      await page.keyboard.press('Tab');
      const href = await page.evaluate(() => document.activeElement?.getAttribute('href') ?? null);
      if (href && expected.includes(href)) reached.add(href);
    }
    expect([...reached].sort()).toEqual([...expected].sort());
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
