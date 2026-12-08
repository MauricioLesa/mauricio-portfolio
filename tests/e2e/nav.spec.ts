import { expect, test, type Page } from '@playwright/test';

// The collapsed menu below the lg breakpoint (src/components/Nav.tsx): a <details> that works without
// JavaScript (FR-029) and, with it, closes like a menu should.

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main' }).locator('details');
const toggle = (page: Page) => menu(page).getByText('Menu', { exact: true });

async function openMenu(page: Page) {
  await toggle(page).click();
  await expect(menu(page)).toHaveAttribute('open', '');
}

test.describe('Mobile menu', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-pixel-7', 'The menu collapses only on small screens');
    await page.goto('/');
  });

  test('closes after following a link', async ({ page }) => {
    await openMenu(page);
    await menu(page).getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(menu(page)).not.toHaveAttribute('open');
  });

  test('closes after following the link to the current page', async ({ page }) => {
    await openMenu(page);
    await menu(page).getByRole('link', { name: 'Home' }).click();
    await expect(menu(page)).not.toHaveAttribute('open');
  });

  test('closes on Escape and returns focus to the toggle', async ({ page }) => {
    await openMenu(page);
    await menu(page).getByRole('link', { name: 'About' }).focus();
    await page.keyboard.press('Escape');
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(toggle(page)).toBeFocused();
  });

  test('closes on a click outside it', async ({ page }) => {
    await openMenu(page);
    // The page's left gutter, halfway down: no link there, and the right-aligned menu never covers it.
    const { height } = page.viewportSize()!;
    await page.mouse.click(4, Math.round(height / 2));
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(page).toHaveURL(/\/$/);
  });

  test('stays open when a link is opened in a new tab (modifier click)', async ({ page, context }) => {
    await openMenu(page);
    const newPage = context.waitForEvent('page');
    await menu(page).getByRole('link', { name: 'About' }).click({ modifiers: ['ControlOrMeta'] });
    await (await newPage).close();
    await expect(menu(page)).toHaveAttribute('open', '');
  });

  test.describe('without JavaScript (FR-029)', () => {
    test.use({ javaScriptEnabled: false });

    test('still opens and its links still work', async ({ page }) => {
      await openMenu(page);
      await menu(page).getByRole('link', { name: 'About' }).click();
      await expect(page).toHaveURL(/\/about$/);
    });
  });
});
