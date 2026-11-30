import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './helpers/a11y';

// T087 / V13 / FR-022: the 4 refusal categories (FR-016 to FR-019), each with a reason and at
// least one example exchange shown as a <figure> pairing the prompt and the response.
// Written out from the spec (US4) on purpose rather than imported from the page: the spec is the oracle.
const CATEGORIES = ['Off-topic requests', 'System prompt disclosure', 'Personal contact data', 'Unsupported claims'];

test.describe('Guardrails', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/guardrails');
  });

  test('has a page heading and the intro from the MDX body', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Guardrails' })).toBeVisible();
    await expect(page.getByTestId('guardrails-intro')).toHaveText(/\w/);
  });

  for (const name of CATEGORIES) {
    test(`"${name}" has a reason and at least one prompt/response example`, async ({ page }) => {
      const section = page.getByRole('region', { name });
      await expect(section.getByRole('heading', { level: 2, name })).toBeVisible();
      await expect(section.getByTestId('guardrail-reason')).toHaveText(/\w/);

      const examples = section.getByRole('figure');
      expect(await examples.count()).toBeGreaterThan(0);
      for (const example of await examples.all()) {
        await expect(example.getByTestId('example-prompt')).toHaveText(/\w/);
        await expect(example.getByTestId('example-response')).toHaveText(/\w/);
      }
    });
  }

  test('lists exactly the 4 categories', async ({ page }) => {
    const headings = page.getByRole('main').getByRole('heading', { level: 2 });
    expect((await headings.allInnerTexts()).map((t) => t.trim())).toEqual(CATEGORIES);
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await expectNoA11yViolations(page);
  });
});
