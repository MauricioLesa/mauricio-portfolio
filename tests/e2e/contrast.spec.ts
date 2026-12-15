import { expect, test, type Locator } from '@playwright/test';
import { FOOTER_LINKS } from '../../src/shared/profile-links';
import { expectNoA11yViolations, expectReadableText } from './helpers/a11y';

// Text colors in both themes. Measures computed colors, because axe treats a 1:1 contrast (a link
// colored like its button background) as "incomplete" rather than as a violation.

const colorOf = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).color);

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`Contrast, FR-028 / SC-007 (${colorScheme})`, () => {
    test.use({ colorScheme });

    test('home: "Contact me" and "Download CV" are readable', async ({ page }) => {
      await page.goto('/');
      const main = page.getByRole('main');
      await expectReadableText(main.getByRole('link', { name: 'Contact me' }), '"Contact me"');
      await expectReadableText(main.getByRole('link', { name: 'Download CV' }), '"Download CV"');
      await expectNoA11yViolations(page);
    });

    test('/cv: "Download CV" is readable', async ({ page }) => {
      await page.goto('/cv');
      await expectReadableText(page.getByRole('main').getByRole('link', { name: 'Download CV' }), '"Download CV"');
      await expectNoA11yViolations(page);
    });

    test('the footer contact and profile links are readable', async ({ page }) => {
      // About, because Home and CV already have their own contrast checks above.
      await page.goto('/about');
      const links = await page.getByRole('contentinfo').getByRole('link').all();
      expect(links.length, 'footer links: the email, then FOOTER_LINKS').toBe(1 + FOOTER_LINKS.length);
      for (const link of links) await expectReadableText(link, `footer link "${await link.textContent()}"`);
      await expectNoA11yViolations(page);
    });

    test('the skip link is visible and readable while focused', async ({ page }) => {
      await page.goto('/');
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: 'Skip to content' });
      await expect(skip).toBeFocused();
      await expect(skip).toBeInViewport();
      await expectReadableText(skip, 'skip link');
      await expectNoA11yViolations(page);
    });

    test('the site name and menu use the body text color', async ({ page }) => {
      await page.goto('/');
      const foreground = await colorOf(page.locator('body'));

      const siteName = page.getByRole('banner').getByRole('link').first();
      expect(await colorOf(siteName), 'site name color').toBe(foreground);
      await expectReadableText(siteName, 'site name');

      const menu = page.getByRole('navigation', { name: 'Main' });
      // Below the lg breakpoint the links sit in the collapsed <details> menu; open it to measure them.
      const toggle = menu.getByText('Menu', { exact: true });
      if (await toggle.isVisible()) await toggle.click();
      const links = await menu.getByRole('link').filter({ visible: true }).all();
      expect(links.length, 'visible menu links').toBeGreaterThan(0);
      for (const link of links) {
        const label = `menu link "${await link.textContent()}"`;
        expect(await colorOf(link), `${label} color`).toBe(foreground);
        await expectReadableText(link, label);
      }
    });
  });
}
