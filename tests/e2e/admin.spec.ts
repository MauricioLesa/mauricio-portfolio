import { expect, test, type Page } from '@playwright/test';
import { ADMIN_CACHE_CONTROL } from '../../src/shared/cache';
import { expectNoA11yViolations } from './helpers/a11y';

// T061, T062: the admin shell against a mocked API. The real API, Cognito and the cookies' flags
// are covered by the API's tests and the deployed security check (T065).

const SESSION = { user: { email: 'admin@example.com' }, role: 'admin', expiresAt: '2030-01-01T12:00:00.000Z' };
const COGNITO_LOGOUT = 'https://login.example.auth.us-east-2.amazoncognito.com/logout?client_id=c&logout_uri=x';
const CSRF_TOKEN = 'csrf-token-from-cookie';

/** Answers the session route as signed in, with the session and CSRF cookies the API would set. */
async function signedIn(page: Page) {
  // Set by a response, as the API's callback does: addCookies refuses `__Host-` names on http://localhost.
  await page.route('**/api/auth/callback', (route) =>
    route.fulfill({
      headers: {
        'set-cookie': [
          '__Host-session=opaque-session-key; Path=/; Secure; HttpOnly; SameSite=Lax',
          `__Host-csrf=${CSRF_TOKEN}; Path=/; Secure; SameSite=Lax`,
        ].join('\n'),
      },
      body: 'signed in',
    }),
  );
  await page.goto('/api/auth/callback');
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: SESSION }));
}

test.describe('Admin', () => {
  test('sends a visitor with no session to sign in, coming back to /admin', async ({ page }) => {
    await page.route('**/api/auth/session', (route) => route.fulfill({ status: 401, json: { error: 'unauthorized' } }));
    await page.route('**/api/auth/login?**', (route) => route.fulfill({ body: 'login' }));
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/api\/auth\/login\?returnTo=%2Fadmin$/);
  });

  test('shows who is signed in, and page scripts cannot read the session cookie', async ({ page }) => {
    await signedIn(page);
    await page.goto('/admin');
    await expect(page.getByTestId('admin-email')).toHaveText('admin@example.com');
    expect(await page.evaluate(() => document.cookie)).not.toContain('__Host-session');
    await expectNoA11yViolations(page);
  });

  test('signs out with the CSRF header, then through Cognito’s logout', async ({ page }) => {
    await signedIn(page);
    let csrfHeader: string | undefined;
    await page.route('**/api/auth/logout', (route) => {
      csrfHeader = route.request().headers()['x-csrf-token'];
      return route.fulfill({ json: { logoutUrl: COGNITO_LOGOUT } });
    });
    await page.route(`${new URL(COGNITO_LOGOUT).origin}/**`, (route) => route.fulfill({ body: 'cognito logout' }));
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(COGNITO_LOGOUT);
    expect(csrfHeader).toBe(CSRF_TOKEN);
  });

  test('says when sign-out failed instead of leaving', async ({ page }) => {
    await signedIn(page);
    await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 500, json: { error: 'internal_error' } }));
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Something went wrong');
    await expect(page).toHaveURL(/\/admin$/);
  });

  test('the signed-out page says signed out, or sign-in failed, with no detail', async ({ page }) => {
    await page.goto('/admin/signed-out');
    await expect(page.getByRole('heading', { level: 1, name: 'Signed out' })).toBeVisible();
    await page.goto('/admin/signed-out?reason=signin_failed');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign-in failed' })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('admin pages are never cached, indexed or sent as a referrer', async ({ request }) => {
    for (const path of ['/admin', '/admin/signed-out']) {
      const headers = (await request.get(path)).headers();
      expect(headers['cache-control'], path).toBe(ADMIN_CACHE_CONTROL);
      expect(headers['x-robots-tag'], path).toBe('noindex, nofollow');
      expect(headers['referrer-policy'], path).toBe('no-referrer');
    }
  });

  test('/admin is not in the sitemap, robots.txt or the menu', async ({ page, request }) => {
    expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/admin');
    expect(await (await request.get('/robots.txt')).text()).not.toContain('/admin');
    await page.goto('/');
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  });
});
