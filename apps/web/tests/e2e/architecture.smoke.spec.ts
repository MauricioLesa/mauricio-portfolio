import { expect, test } from '@playwright/test';
import { REQUIRED_PRACTICES } from '../../src/server/content/schemas';
import { expectNoA11yViolations } from './helpers/a11y';

// V14 / FR-024: a diagram with a text alternative, a written explanation, and the 8 good practices
// each with where it is applied.

/** FR-024's "one or two sentences": a word, at least 20 more characters, then end punctuation. */
const SENTENCE = /\w.{20,}[.!?]$/;

test.describe('Architecture', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/architecture');
  });

  test('has a page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Architecture' })).toBeVisible();
  });

  test('the diagram is an image with a title and a description', async ({ page }) => {
    const diagram = page.locator('svg[role="img"]');
    await expect(diagram).toHaveCount(1);
    await expect(diagram.locator('title')).not.toBeEmpty();
    await expect(diagram.locator('desc')).not.toBeEmpty();
    await expect(page.getByRole('img', { name: /architecture/i })).toBeVisible();
  });

  test('has a written explanation', async ({ page }) => {
    const explanation = page.getByRole('region', { name: 'How the site runs' });
    await expect(explanation.locator('p').first()).not.toBeEmpty();
  });

  test('lists all 8 good practices, each with where it is applied', async ({ page }) => {
    const practices = page.getByRole('region', { name: 'Good practices' });
    for (const name of REQUIRED_PRACTICES) {
      // Each practice is a <dt>/<dd> pair grouped in a <div> (allowed inside <dl>).
      const practice = practices.locator('dl > div').filter({ has: page.locator('dt', { hasText: name }) });
      await expect(practice, name).toHaveCount(1);
      await expect(practice.locator('dd'), `where "${name}" is applied`).toHaveText(SENTENCE);
    }
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
