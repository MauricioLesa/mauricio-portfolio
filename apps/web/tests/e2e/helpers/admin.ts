import type { Page } from '@playwright/test';
import { CALLBACK_URL, CSRF_COOKIE, SESSION_COOKIE, SESSION_URL } from '../../../src/shared/admin-auth';
import { CONNECTIONS_URL } from '../../../src/shared/admin-connections';

/** What the mocked session route answers when signed in. */
export const SESSION = { user: { email: 'admin@example.com' }, role: 'admin', expiresAt: '2030-01-01T12:00:00.000Z' };
/** The CSRF cookie's value, which writes must send back in the header. */
export const CSRF_TOKEN = 'csrf-token-from-cookie';

/** Answers the session route as signed in, with the session and CSRF cookies the API would set, and no connected app. */
export async function signedIn(page: Page) {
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
  await page.route(`**${CONNECTIONS_URL}`, (route) => route.fulfill({ json: { connections: [] } }));
}
