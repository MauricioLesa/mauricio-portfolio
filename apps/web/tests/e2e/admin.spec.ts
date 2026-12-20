import { expect, test, type Page } from '@playwright/test';
import {
  ADMIN_PATH,
  CALLBACK_URL,
  CSRF_COOKIE,
  LOGIN_URL,
  LOGOUT_URL,
  SESSION_COOKIE,
  SESSION_URL,
  SIGNED_OUT_PATH,
  SIGN_IN_FAILED_REASON,
  loginUrl,
} from '../../src/shared/admin-auth';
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
  await page.route(`**${CALLBACK_URL}`, (route) =>
    route.fulfill({
      headers: {
        'set-cookie': [
          `${SESSION_COOKIE}=opaque-session-key; Path=/; Secure; HttpOnly; SameSite=Lax`,
          `${CSRF_COOKIE}=${CSRF_TOKEN}; Path=/; Secure; SameSite=Lax`,
        ].join('\n'),
      },
      body: 'signed in',
    }),
  );
  await page.goto(CALLBACK_URL);
  await page.route(`**${SESSION_URL}`, (route) => route.fulfill({ json: SESSION }));
}

test.describe('Admin', () => {
  test('sends a visitor with no session to sign in, coming back to /admin', async ({ page }) => {
    await page.route(`**${SESSION_URL}`, (route) => route.fulfill({ status: 401, json: { error: 'unauthorized' } }));
    await page.route(`**${LOGIN_URL}?**`, (route) => route.fulfill({ body: 'login' }));
    await page.goto(ADMIN_PATH);
    await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === loginUrl(ADMIN_PATH));
  });

  test('shows who is signed in, and page scripts cannot read the session cookie', async ({ page }) => {
    await signedIn(page);
    await page.goto(ADMIN_PATH);
    await expect(page.getByTestId('admin-email')).toHaveText('admin@example.com');
    expect(await page.evaluate(() => document.cookie)).not.toContain(SESSION_COOKIE);
    await expectNoA11yViolations(page);
  });

  test('signs out with the CSRF header, then through Cognito’s logout', async ({ page }) => {
    await signedIn(page);
    let csrfHeader: string | undefined;
    await page.route(`**${LOGOUT_URL}`, (route) => {
      csrfHeader = route.request().headers()['x-csrf-token'];
      return route.fulfill({ json: { logoutUrl: COGNITO_LOGOUT } });
    });
    await page.route(`${new URL(COGNITO_LOGOUT).origin}/**`, (route) => route.fulfill({ body: 'cognito logout' }));
    await page.goto(ADMIN_PATH);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(COGNITO_LOGOUT);
    expect(csrfHeader).toBe(CSRF_TOKEN);
  });

  test('says when sign-out failed instead of leaving', async ({ page }) => {
    await signedIn(page);
    await page.route(`**${LOGOUT_URL}`, (route) => route.fulfill({ status: 500, json: { error: 'internal_error' } }));
    await page.goto(ADMIN_PATH);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Something went wrong');
    await expect(page).toHaveURL((url) => url.pathname === ADMIN_PATH);
  });

  test('the signed-out page says signed out, or sign-in failed, with no detail', async ({ page }) => {
    await page.goto(SIGNED_OUT_PATH);
    await expect(page.getByRole('heading', { level: 1, name: 'Signed out' })).toBeVisible();
    await page.goto(`${SIGNED_OUT_PATH}?reason=${SIGN_IN_FAILED_REASON}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign-in failed' })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('admin pages are never cached, indexed or sent as a referrer', async ({ request }) => {
    for (const path of [ADMIN_PATH, SIGNED_OUT_PATH]) {
      const headers = (await request.get(path)).headers();
      expect(headers['cache-control'], path).toBe(ADMIN_CACHE_CONTROL);
      expect(headers['x-robots-tag'], path).toBe('noindex, nofollow');
      expect(headers['referrer-policy'], path).toBe('no-referrer');
    }
  });

  test('/admin is not in the sitemap, robots.txt or the menu', async ({ page, request }) => {
    expect(await (await request.get('/sitemap.xml')).text()).not.toContain(ADMIN_PATH);
    expect(await (await request.get('/robots.txt')).text()).not.toContain(ADMIN_PATH);
    await page.goto('/');
    await expect(page.locator(`a[href^="${ADMIN_PATH}"]`)).toHaveCount(0);
  });
});
