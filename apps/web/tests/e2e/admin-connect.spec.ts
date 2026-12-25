import { expect, test, type Page, type Route } from '@playwright/test';
import { ADMIN_CONNECT_PATH, ADMIN_PATH, LOGIN_URL, SESSION_URL, loginUrl } from '../../src/shared/admin-auth';
import { CONNECTIONS_URL, connectUrl, revokeUrl } from '../../src/shared/admin-connections';
import { expectNoA11yViolations } from './helpers/a11y';
import { CSRF_TOKEN, signedIn } from './helpers/admin';

// The approval page and the connected apps list against a mocked API. The real routes, the interaction cookie
// and the guard are covered by the API's tests.

const ID = 'uid-4d2a';
const PAGE = `${ADMIN_CONNECT_PATH}/${ID}`;
const DETAILS = { clientName: 'Codex', redirectHost: '127.0.0.1:53121', loopback: true, permissions: ['kanban:read', 'kanban:write'] };
/** Where the OAuth server sends the browser after an answer; the page then lands on a stub. */
const RESUME_PATH = `/api/auth/oauth/auth/${ID}`;

/** Serves the request's details, and records each answer the page sends. */
async function withRequest(page: Page, details: unknown = DETAILS, answerStatus = 200, redirectTo?: string) {
  const answers: Array<{ action: string; body: unknown; csrf: string | undefined }> = [];
  await page.route(`**${connectUrl(ID)}`, (route) => route.fulfill({ json: details }));
  const answer = (action: string) => async (route: Route) => {
    answers.push({ action, body: route.request().postDataJSON() as unknown, csrf: route.request().headers()['x-csrf-token'] });
    // Slow enough for the test to see the buttons disabled before the page leaves.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ status: answerStatus, json: answerStatus === 200 ? { redirectTo: redirectTo ?? new URL(RESUME_PATH, page.url()).href } : { error: 'x' } });
  };
  await page.route(`**${connectUrl(ID, 'approve')}`, answer('approve'));
  await page.route(`**${connectUrl(ID, 'refuse')}`, answer('refuse'));
  await page.route(`**${RESUME_PATH}`, (route) => route.fulfill({ body: 'resumed' }));
  return answers;
}

test.describe('Approving an app', () => {
  test('sends a signed-out visitor to sign in, coming back to the request', async ({ page }) => {
    await page.route(`**${connectUrl(ID)}`, (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }));
    await page.route(`**${LOGIN_URL}?**`, (route) => route.fulfill({ body: 'login' }));
    await page.goto(PAGE);
    await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === loginUrl(PAGE));
  });

  test('shows the app, where it receives access, the loopback warning and read as fixed', async ({ page }) => {
    await signedIn(page);
    await withRequest(page);
    await page.goto(PAGE);
    await expect(page.getByTestId('client-name')).toHaveText('Codex');
    await expect(page.getByTestId('redirect-host')).toHaveText('127.0.0.1:53121');
    await expect(page.getByRole('note')).toContainText('any program on this computer');
    await expect(page.getByRole('checkbox', { name: /See your Kanban board/ })).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: /See your Kanban board/ })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Change your Kanban board/ })).toBeChecked();
    await expectNoA11yViolations(page);
  });

  test('approves with the chosen permissions and the CSRF header once, then follows the answer', async ({ page }) => {
    await signedIn(page);
    const answers = await withRequest(page);
    await page.goto(PAGE);
    await page.getByRole('checkbox', { name: /Change your Kanban board/ }).uncheck();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Refuse' })).toBeDisabled();
    await expect(page).toHaveURL((url) => url.pathname === RESUME_PATH);
    expect(answers).toStrictEqual([{ action: 'approve', body: { permissions: ['kanban:read'] }, csrf: CSRF_TOKEN }]);
  });

  test('refuses, and never offers write when the app did not ask for it', async ({ page }) => {
    await signedIn(page);
    const answers = await withRequest(page, { ...DETAILS, loopback: false, permissions: ['kanban:read'] });
    await page.goto(PAGE);
    await expect(page.getByTestId('client-name')).toHaveText('Codex');
    await expect(page.getByRole('note')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /Change your Kanban board/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Refuse' }).click();
    await expect(page).toHaveURL((url) => url.pathname === RESUME_PATH);
    expect(answers.map((answer) => answer.action)).toStrictEqual(['refuse']);
  });

  test('does not follow an answer that points to another site', async ({ page }) => {
    await signedIn(page);
    await withRequest(page, DETAILS, 200, 'https://evil.example/steal');
    await page.goto(PAGE);
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Something went wrong');
    await expect(page).toHaveURL((url) => url.pathname === PAGE);
  });

  test('explains an expired request and one already answered', async ({ page }) => {
    await signedIn(page);
    await page.route(`**${connectUrl(ID)}`, (route) => route.fulfill({ status: 404, json: { error: 'not_found' } }));
    await page.goto(PAGE);
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('This request has expired or was started in another browser. Start again from the app.');

    await page.unroute(`**${connectUrl(ID)}`);
    await withRequest(page, DETAILS, 409);
    await page.goto(PAGE);
    await page.getByRole('button', { name: 'Refuse' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('already answered');
  });
});

test.describe('Connected apps', () => {
  test('shows no error while a signed-out browser is on its way to sign in', async ({ page }) => {
    // The session check never answers here, so the page stays where the list has answered 401.
    await page.route(`**${SESSION_URL}`, () => undefined);
    await page.route(`**${CONNECTIONS_URL}`, (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }));
    const listed = page.waitForResponse(`**${CONNECTIONS_URL}`);
    await page.goto(ADMIN_PATH);
    await listed;
    await expect(page.getByText('Loading connected apps…')).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  });

  const CONNECTION = {
    id: '0b7d3f5e-1c2a-4e8b-9f6d-3a5c7e9b1d2f',
    clientName: 'Codex',
    permissions: ['kanban:read', 'kanban:write'],
    createdAt: '2026-12-20T10:00:00.000Z',
    lastUsedAt: '2026-12-24T10:00:00.000Z',
    endsAt: '2027-01-23T10:00:00.000Z',
    state: 'active',
  };

  test('lists each app and revokes one only after a confirmation in the page', async ({ page }) => {
    await signedIn(page);
    let revoked = false;
    let csrf: string | undefined;
    await page.route(`**${CONNECTIONS_URL}`, (route) =>
      route.fulfill({ json: { connections: [{ ...CONNECTION, ...(revoked ? { state: 'revoked', endsAt: '2026-12-25T10:00:00.000Z' } : {}) }] } }),
    );
    await page.route(`**${revokeUrl(CONNECTION.id)}`, (route) => {
      revoked = true;
      csrf = route.request().headers()['x-csrf-token'];
      return route.fulfill({ status: 204 });
    });
    page.on('dialog', () => {
      throw new Error('the page must not open a browser dialog');
    });
    await page.goto(ADMIN_PATH);
    const row = page.getByTestId('connection');
    await expect(row).toContainText('Codex');
    await expect(row).toContainText('Change your Kanban board');
    await expect(row).toContainText('Active');
    await row.getByRole('button', { name: 'Revoke' }).click();
    expect(revoked).toBe(false);
    await row.getByRole('button', { name: 'Yes, revoke' }).click();
    await expect(row).toContainText('Revoked');
    await expect(row.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
    expect(csrf).toBe(CSRF_TOKEN);
    await expectNoA11yViolations(page);
  });
});
