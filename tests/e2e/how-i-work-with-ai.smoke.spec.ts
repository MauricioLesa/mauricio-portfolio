import { expect, test } from '@playwright/test';
import { REQUIRED_WORKFLOW_STEPS } from '../../src/server/content/schemas';
import { expectNoA11yViolations } from './helpers/a11y';

// V14 / FR-023: the spec-driven workflow steps in order, and how agent-written code is reviewed.

test.describe('How I work with AI', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/how-i-work-with-ai');
  });

  test('has a page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'How I work with AI' })).toBeVisible();
  });

  test('lists the workflow steps in order', async ({ page }) => {
    const items = page.getByRole('list', { name: 'Workflow' }).getByRole('listitem');
    // Each item but the last also holds an aria-hidden "›" separator, so match the start only.
    await expect(items).toHaveText(REQUIRED_WORKFLOW_STEPS.map((step) => new RegExp(`^${step}\\b`, 'i')));
  });

  test('explains how agent-written code is reviewed', async ({ page }) => {
    const approach = page.getByRole('region', { name: 'How I work' });
    await expect(approach).toContainText(/review/i);
    await expect(approach).toContainText(/diff/i);
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
