import { randomUUID } from 'node:crypto';
import { expect, test, type TestInfo } from '@playwright/test';
import { CV_PAGES } from '../../src/shared/cv';
import { expectNoA11yViolations } from './helpers/a11y';

// T050 / FR-007: the HTML CV.
test.describe('CV', () => {
  test('renders the experience, skills and education sections', async ({ page }) => {
    await page.goto('/cv');
    await expect(page.getByRole('heading', { level: 1 })).not.toBeEmpty();

    const experience = page.getByRole('region', { name: 'Experience' });
    expect(await experience.getByRole('article').count()).toBeGreaterThan(0);

    const skills = page.getByRole('region', { name: 'Skills' });
    expect(await skills.getByRole('listitem').count()).toBeGreaterThan(0);

    const education = page.getByRole('region', { name: 'Education' });
    expect(await education.getByRole('listitem').count()).toBeGreaterThan(0);
  });

  test('has a "Download CV" link to the download route', async ({ page }) => {
    await page.goto('/cv');
    const link = page.getByRole('main').getByRole('link', { name: 'Download CV' });
    await expect(link).toHaveAttribute('href', '/api/cv/link');
    await expect(link).toHaveAttribute('rel', 'nofollow');
  });

  test('ignores query strings: /cv?link=<script> renders exactly like /cv', async ({ page }) => {
    await page.goto('/cv');
    const plain = await page.getByRole('main').innerHTML();
    await page.goto('/cv?link=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    expect(await page.getByRole('main').innerHTML()).toBe(plain);
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await page.goto('/cv');
    await expectNoA11yViolations(page);
  });
});

// T050: the download flow (V5–V7) in fake mode, where the grant ends on the test-fixture PDF.
// Every CV request counts against the visitor's hourly limit, and all tests reach the server from
// the same machine. In fake mode the server takes the visitor IP from X-Forwarded-For, so each
// test sends its own address and gets its own count.
test.describe('CV download', () => {
  test.skip(
    !!process.env.PLAYWRIGHT_BASE_URL &&
      !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(process.env.PLAYWRIGHT_BASE_URL),
    'Needs a local fake-mode server: a deployed site ignores X-Forwarded-For and serves the real CV.',
  );

  /** The server's RATE_LIMIT_CV_PER_HOUR default; the e2e server runs without it set. */
  const CV_LIMIT_PER_HOUR = 10;
  const GRANT_URL = /^\/api\/cv\/file\/[0-9a-f]{32}$/;
  const endsWith = (path: string) => new RegExp(`${path}$`);

  /**
   * A fresh IP per test and per run, so tests never share a rate limit, also when they run again
   * within the hour against a server that is still up (its counts live as long as it does).
   */
  const RUN_SALT = randomUUID();
  function visitorIp(testInfo: TestInfo) {
    const hash = [...`${RUN_SALT}|${testInfo.testId}|${testInfo.repeatEachIndex}|${testInfo.retry}`].reduce(
      (h, c) => (h * 31 + c.charCodeAt(0)) >>> 0,
      7,
    );
    return `10.${(hash >>> 16) & 255}.${(hash >>> 8) & 255}.${hash & 255}`;
  }

  /** The `request` fixture has its own context, so it doesn't get the page's extra headers. */
  const visitorHeaders = (testInfo: TestInfo) => ({ 'x-forwarded-for': visitorIp(testInfo) });

  test.beforeEach(async ({ page }, testInfo) => {
    await page.setExtraHTTPHeaders(visitorHeaders(testInfo));
  });

  test('following "Download CV" downloads cv.pdf (V5)', async ({ page }) => {
    await page.goto('/cv');
    const download = page.waitForEvent('download');
    await page.getByRole('main').getByRole('link', { name: 'Download CV' }).click();
    expect((await download).suggestedFilename()).toBe('cv.pdf');
  });

  test('the link ends in a PDF response: 303 to the grant, 302 to the file', async ({ request }, testInfo) => {
    const headers = visitorHeaders(testInfo);
    const issued = await request.get('/api/cv/link', { headers, maxRedirects: 0 });
    expect(issued.status()).toBe(303);
    const grantUrl = issued.headers()['location']!;
    expect(grantUrl).toMatch(GRANT_URL);

    const pdf = await request.get(grantUrl, { headers });
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toBe('application/pdf');
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  // Waiting 5 minutes for a real expiry is too slow for e2e; an unknown grant takes the same path
  // (resolveCvGrant -> link expired). Expiry itself is unit-tested (cvLink.test.ts, routes.test.ts).
  test('a dead link ends on the link-expired page, which offers a new one (V6)', async ({ page }) => {
    await page.goto(`/api/cv/file/${'0'.repeat(32)}`);
    await expect(page).toHaveURL(endsWith(CV_PAGES.linkExpired));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('CV link expired');
    await expect(page.getByRole('status')).toHaveText('This download link has expired.');

    const download = page.waitForEvent('download');
    await page.getByRole('main').getByRole('link', { name: 'Request a new link' }).click();
    expect((await download).suggestedFilename()).toBe('cv.pdf');
  });

  test('the request past the hourly limit ends on the too-many-requests page (FR-032)', async ({ page, request }, testInfo) => {
    const headers = visitorHeaders(testInfo);
    for (let i = 0; i < CV_LIMIT_PER_HOUR; i++) {
      const issued = await request.get('/api/cv/link', { headers, maxRedirects: 0 });
      expect(issued.status()).toBe(303);
      expect(issued.headers()['location']).toMatch(GRANT_URL);
    }
    await page.goto('/cv');
    await page.getByRole('main').getByRole('link', { name: 'Download CV' }).click();

    await expect(page).toHaveURL(endsWith(CV_PAGES.tooManyRequests));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Too many CV requests');
    await expect(page.getByRole('status')).toContainText('Please try again later.');
    await expect(page.getByRole('main').getByRole('link', { name: 'Contact me' })).toHaveAttribute('href', /^mailto:/);
    await page.getByRole('main').getByRole('link', { name: 'back to the CV' }).click();
    await expect(page).toHaveURL(/\/cv$/);
  });

  for (const path of Object.values(CV_PAGES)) {
    test(`${path} is not indexed and has no serious accessibility violations`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /expired|too many/i })).toHaveCount(0);
      await expectNoA11yViolations(page);
    });
  }
});
