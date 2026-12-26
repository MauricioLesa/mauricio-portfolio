import { createHash } from 'node:crypto';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { ADMIN_CONNECT_PATH, ADMIN_PATH, SESSION_URL, SIGNED_OUT_PATH } from '../../src/shared/admin-auth';
import {
  ADMIN_NONCE_PATHS,
  API_CONTENT_SECURITY_POLICY,
  NO_REFERRER_POLICY,
  PUBLIC_CONTENT_SECURITY_POLICY,
  SITE_SECURITY_HEADERS,
} from '../../src/shared/security-headers';
import { caseStudyHref } from './helpers/paths';

// T060 (FR-006, SR-01): the CSP and the other security headers on public pages, the admin pages and
// the API, and that the enforced policies block nothing the pages themselves need.

const PUBLIC_PAGES = ['/', '/assistant', '/evals', caseStudyHref('portfolio-ai-assistant'), '/no-such-page'];
/** Paths the admin rule matches (Next.js compares paths case-insensitively) but that are 404 pages. */
const ADMIN_LOOKALIKES = ['/ADMIN', '/admin/no-such-page'];

/** The `script-src` directive of a policy. */
function scriptSources(policy: string): string {
  return policy.split(';').map((directive) => directive.trim()).find((directive) => directive.startsWith('script-src ')) ?? '';
}

/** Checks the headers every response carries; the admin and API rules send no referrer. */
function expectSiteSecurityHeaders(response: APIResponse, path: string) {
  const sendsNoReferrer = /^\/(admin|api)(\/|$)/i.test(path);
  for (const { key, value } of SITE_SECURITY_HEADERS) {
    const expected = key === 'Referrer-Policy' && sendsNoReferrer ? NO_REFERRER_POLICY : value;
    expect(response.headers()[key.toLowerCase()], `${path} ${key}`).toBe(expected);
  }
}

/** Collects the page's CSP violations, from before its first script runs. */
async function recordCspViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { cspViolations: string[] }).cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
  return () => page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations);
}

test.describe('Security headers', () => {
  test('public pages and the 404 page carry the fixed policy and the site headers', async ({ request }) => {
    for (const path of [...PUBLIC_PAGES, ...ADMIN_LOOKALIKES]) {
      const response = await request.get(path);
      expect(response.headers()['content-security-policy'], path).toBe(PUBLIC_CONTENT_SECURITY_POLICY);
      expectSiteSecurityHeaders(response, path);
    }
  });

  test('admin pages carry a fresh nonce on every request, and it is on every inline script', async ({ request }) => {
    for (const path of [...ADMIN_NONCE_PATHS, `${ADMIN_CONNECT_PATH}/example-id`]) {
      const nonces: string[] = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await request.get(path);
        const policy = response.headers()['content-security-policy'] ?? '';
        expectSiteSecurityHeaders(response, path);
        expect(scriptSources(policy), path).not.toContain("'unsafe-inline'");
        const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? '';
        expect(nonce, path).not.toBe('');
        nonces.push(nonce);

        // An inline script runs only with this response's nonce, or when the policy lists its hash.
        const html = await response.text();
        for (const [, attributes = '', body = ''] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
          if (/\bsrc=/.test(attributes)) continue;
          const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
          const allowed = attributes.includes(`nonce="${nonce}"`) || policy.includes(hash);
          expect(allowed, `${path}: ${body.slice(0, 60)}`).toBe(true);
        }
      }
      expect(nonces[0], path).not.toBe(nonces[1]);
    }
  });

  test('the API carries its own policy', async ({ request }) => {
    const response = await request.post('/api/chat', { data: {} });
    expect(response.headers()['content-security-policy']).toBe(API_CONTENT_SECURITY_POLICY);
    expectSiteSecurityHeaders(response, '/api/chat');
  });

  for (const path of PUBLIC_PAGES) {
    test(`${path} runs with no CSP violation`, async ({ page }) => {
      const violations = await recordCspViolations(page);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(await violations()).toStrictEqual([]);
    });
  }

  test('/admin runs with no CSP violation', async ({ page }) => {
    const violations = await recordCspViolations(page);
    await page.route(`**${SESSION_URL}`, (route) =>
      route.fulfill({ json: { user: { email: 'admin@example.com' }, role: 'admin', expiresAt: '2030-01-01T12:00:00.000Z' } }),
    );
    await page.goto(ADMIN_PATH);
    // Shown only after the page's scripts ran and fetched the session.
    await expect(page.getByTestId('admin-email')).toHaveText('admin@example.com');
    expect(await violations()).toStrictEqual([]);
  });

  test('/admin/signed-out runs with no CSP violation', async ({ page }) => {
    const violations = await recordCspViolations(page);
    await page.goto(SIGNED_OUT_PATH);
    await expect(page.getByRole('heading', { level: 1, name: 'Signed out' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await violations()).toStrictEqual([]);
  });
});
