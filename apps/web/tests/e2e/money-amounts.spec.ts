import { expect, test } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getProjectSlugs } from '../../src/server/content';
import { findMoneyAmounts } from '../../src/shared/money-amounts';
import { caseStudyHref } from './helpers/paths';

/**
 * /evals is left out: its costs are measurements of recorded eval runs (evals/results), not limits
 * or prices, so they belong on that page.
 */
const PATHS_WITH_MEASURED_COSTS = new Set(['/evals']);

test('no page states a money amount', async ({ page }) => {
  const paths = [
    ...NAV_ITEMS.map((item) => item.href).filter((href) => !PATHS_WITH_MEASURED_COSTS.has(href)),
    ...(await getProjectSlugs()).map(caseStudyHref),
  ];

  for (const path of paths) {
    await page.goto(path);
    // All text, including the diagram's <desc>, but not the inline scripts (their "$1" are RSC references).
    const text = await page.evaluate(() => {
      const body = document.body.cloneNode(true) as HTMLElement;
      for (const element of body.querySelectorAll('script, style')) element.remove();
      return body.textContent ?? '';
    });
    expect(findMoneyAmounts(text), `${path} money amounts`).toEqual([]);
  }
});
