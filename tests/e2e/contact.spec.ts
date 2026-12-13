import { expect, test } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getProjectSlugs, getPublicEmail } from '../../src/server/content';
import { findEmails, findPhoneNumber } from '../../src/shared/contact-patterns';
import { caseStudyHref } from './helpers/paths';

// T040 / V4 / FR-005: the public email is the only email or phone-like contact anywhere on the site.
// The email and the page list come from the same content the site is built from.
test.describe('Contact', () => {
  test('"Contact me" opens an email to the public address', async ({ page }) => {
    const email = await getPublicEmail();
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Contact me' })).toHaveAttribute('href', `mailto:${email}`);
  });

  test('no page contains a phone number or any email but the public one', async ({ page }) => {
    const email = (await getPublicEmail()).toLowerCase();
    const paths = [...NAV_ITEMS.map((item) => item.href), ...(await getProjectSlugs()).map(caseStudyHref)];

    for (const path of paths) {
      const response = await page.goto(path);
      const html = (await response?.text()) ?? '';
      expect(html, `${path} HTML`).not.toBe('');
      expect(findPhoneNumber(html), `${path} phone number`).toBeNull();
      const others = findEmails(html).filter((found) => found.toLowerCase() !== email);
      expect(others, `${path} emails`).toEqual([]);
    }
  });
});
