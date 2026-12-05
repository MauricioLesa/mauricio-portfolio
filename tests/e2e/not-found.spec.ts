import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './helpers/a11y';

// T030: the page for unknown URLs, inside the site layout, with a way back home.
test.describe('Not found', () => {
  test('answers 404 with a heading, the menu and a link home', async ({ page }) => {
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeAttached();

    await page.getByRole('main').getByRole('link', { name: 'Go to the home page' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('one-liner')).toBeVisible();
  });

  test('is also shown for an unknown case study', async ({ page }) => {
    await page.goto('/projects/no-such-project');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  });

  // FR-001 amendment 2026-12-02: the page was removed; guards against the route coming back by accident.
  test('answers 404 for the removed How I work with AI page', async ({ request }) => {
    expect((await request.get('/how-i-work-with-ai')).status()).toBe(404);
  });

  test('answers 404, not 500, for a case-study URL with a malformed escape', async ({ request }) => {
    for (const path of ['/projects/%E0%A4%A', '/projects/%']) {
      expect((await request.get(path)).status(), path).toBe(404);
    }
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await page.goto('/no-such-page');
    await expectNoA11yViolations(page);
  });
});
