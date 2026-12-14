import { expect, test, type Locator } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getProjectSlugs } from '../../src/server/content';
import { FOOTER_LINKS, LINKEDIN_PROFILE, OWNER_PROFILES, type ExternalLink } from '../../src/shared/profile-links';
import { caseStudyHref } from './helpers/paths';

// The owner's GitHub and LinkedIn profiles and this site's source: in the footer of every page and
// in the Home contact area (src/shared/profile-links.ts).

/** Fails unless `scope` has a link with `link`'s exact name, href and rel that opens in the same tab. */
async function expectExternalLink(scope: Locator, link: ExternalLink, where: string) {
  const anchor = scope.getByRole('link', { name: link.label, exact: true });
  await expect(anchor, `${where}: "${link.label}"`).toHaveAttribute('href', link.href);
  await expect(anchor, `${where}: "${link.label}" rel`).toHaveAttribute('rel', link.rel);
  await expect(anchor, `${where}: "${link.label}" opens in the same tab`).not.toHaveAttribute('target');
}

test.describe('Profile links', () => {
  test('every page has the GitHub, LinkedIn and source links in its footer', async ({ page }) => {
    const paths = [
      ...NAV_ITEMS.map((item) => item.href),
      ...(await getProjectSlugs()).map(caseStudyHref),
      '/no-such-page',
    ];
    for (const path of paths) {
      await page.goto(path);
      const footer = page.getByRole('contentinfo');
      for (const link of FOOTER_LINKS) await expectExternalLink(footer, link, path);
    }
  });

  test('the Home contact area lists both profiles', async ({ page }) => {
    await page.goto('/');
    const contactArea = page.getByRole('main').getByRole('list', { name: 'Profiles', exact: true });
    for (const link of OWNER_PROFILES) await expectExternalLink(contactArea, link, 'Home contact area');
  });

  test('the LinkedIn link requests the percent-encoded profile URL', async ({ page }) => {
    // Answer locally instead of loading LinkedIn: the test only needs the URL the browser asks for.
    const requested: string[] = [];
    await page.route('https://www.linkedin.com/**', (route) => {
      requested.push(route.request().url());
      return route.fulfill({ contentType: 'text/html', body: '<title>stub</title>' });
    });
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: LINKEDIN_PROFILE.label, exact: true }).click();
    await expect(page).toHaveURL(LINKEDIN_PROFILE.href);
    expect(requested).toEqual([LINKEDIN_PROFILE.href]);
  });
});
