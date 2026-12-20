import { expect, test, type Page } from '@playwright/test';
import { CV_PDF } from '../../src/shared/cv';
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

/** Follows "Download CV" on `path` and checks the browser saves the PDF under its download name. */
async function expectDownloadsPdf(page: Page, path: string) {
  await page.goto(path);
  const download = page.waitForEvent('download');
  await page.getByRole('main').getByRole('link', { name: 'Download CV' }).click();
  expect((await download).suggestedFilename()).toBe(CV_PDF.fileName);
}

// T127 / FR-007: the PDF that `npm run cv:pdf` renders to public/cv.pdf, linked directly.
test.describe('CV download', () => {
  test('/cv.pdf answers 200 with a PDF body', async ({ request }) => {
    const pdf = await request.get(CV_PDF.href);
    expect(pdf.status(), 'public/cv.pdf is missing: run `npm run cv:pdf` before building').toBe(200);
    expect(pdf.headers()['content-type']).toBe('application/pdf');
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  for (const path of ['/', '/cv']) {
    test(`"Download CV" on ${path} downloads the PDF`, ({ page }) => expectDownloadsPdf(page, path));
  }

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('"Download CV" still downloads the PDF', ({ page }) => expectDownloadsPdf(page, '/cv'));
  });
});

// Old links to the private download flow must not reach anything now.
test.describe('Removed CV download routes', () => {
  /** Any well-formed ID of the old grants (32 hex characters). */
  const OLD_GRANT_ID = '0'.repeat(32);

  for (const path of [
    '/api/cv/link',
    `/api/cv/file/${OLD_GRANT_ID}`,
    '/api/cv/test-fixture',
    '/cv/link-expired',
    '/cv/too-many-requests',
  ]) {
    test(`${path} answers 404`, async ({ request }) => {
      expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(404);
    });
  }
});
