import { expect, test } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getProjectSlugs } from '../../src/server/content';
import { API_CACHE_CONTROL, CV_PDF_CACHE_CONTROL, EVALS_CACHE_CONTROL, PAGE_CACHE_CONTROL } from '../../src/shared/cache';
import { CV_PDF } from '../../src/shared/cv';
import { caseStudyHref } from './helpers/paths';

// T048: CloudFront caches what the origin's Cache-Control allows, so these headers are the cache
// policy. Plus robots.txt and the sitemap.

/** Menu pages with their own policy, each checked by its own test below. */
const OWN_POLICY = new Set(['/evals']);

test.describe('Caching headers', () => {
  test('the page and API policies are the ones T048 specifies', () => {
    expect(PAGE_CACHE_CONTROL).toBe('public, s-maxage=86400, stale-while-revalidate=604800');
    expect(API_CACHE_CONTROL).toBe('no-store');
  });

  test('the Evals policy is the one T100 specifies', () => {
    expect(EVALS_CACHE_CONTROL).toBe('public, s-maxage=300');
  });

  test('pages may be cached for a day and served stale for a week', async ({ request }) => {
    const pages = NAV_ITEMS.map((item) => item.href).filter((href) => !OWN_POLICY.has(href));
    const slugs = await getProjectSlugs();
    for (const path of [...pages, ...slugs.map(caseStudyHref)]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['cache-control'], path).toBe(PAGE_CACHE_CONTROL);
    }
  });

  test('the Evals page is cached for 5 minutes only, so a new run shows soon', async ({ request }) => {
    const response = await request.get('/evals');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe(EVALS_CACHE_CONTROL);
  });

  test('browsers revalidate the CV PDF on every download, so they never keep an old CV (T127)', async ({ request }) => {
    expect(CV_PDF_CACHE_CONTROL).toBe('public, max-age=0, must-revalidate, s-maxage=86400');
    const response = await request.get(CV_PDF.href);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe(CV_PDF_CACHE_CONTROL);
  });

  test('the API is never cached', async ({ request }) => {
    const response = await request.post('/api/chat', { data: {} });
    expect(response.status()).toBe(400);
    expect(response.headers()['cache-control']).toBe(API_CACHE_CONTROL);
  });

  test("Next.js's hashed assets keep their immutable caching", async ({ page, request }) => {
    await page.goto('/');
    const src = await page.locator('script[src^="/_next/static/"]').first().getAttribute('src');
    expect(src).toBeTruthy();
    const response = await request.get(src!);
    expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  });
});

test.describe('Response headers', () => {
  test('pages do not advertise the framework (no X-Powered-By)', async ({ request }) => {
    const response = await request.get('/');
    expect(response.headers()['x-powered-by']).toBeUndefined();
  });
});

test.describe('Font preloads', () => {
  // Geist Mono is used only by inline code on a few pages, so only the body font (Geist) is preloaded.
  test('only the body font is preloaded, not the mono font', async ({ page }) => {
    await page.goto('/');
    const preloads = page.locator('link[rel="preload"][as="font"]');
    await expect(preloads).toHaveCount(1);

    const preloaded = new URL((await preloads.getAttribute('href'))!, page.url()).pathname;
    const monoFiles = await page.evaluate(() =>
      [...document.styleSheets].flatMap((sheet) =>
        [...sheet.cssRules]
          .filter((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule)
          .filter((rule) => /mono/i.test(rule.style.getPropertyValue('font-family')))
          .flatMap((rule) => [...rule.style.getPropertyValue('src').matchAll(/url\("?([^")]+)"?\)/g)])
          // Relative font URLs resolve against the stylesheet, not the page.
          .map((match) => new URL(match[1]!, sheet.href ?? document.baseURI).pathname),
      ),
    );
    expect(monoFiles.length, 'Geist Mono @font-face files').toBeGreaterThan(0);
    expect(monoFiles).not.toContain(preloaded);
  });
});

test.describe('Crawlers', () => {
  test('robots.txt allows the site, disallows the API and points to the sitemap', async ({ request }) => {
    const body = await (await request.get('/robots.txt')).text();
    expect(body).toMatch(/^User-Agent: \*$/m);
    expect(body).toMatch(/^Disallow: \/api\/$/m);
    expect(body).toMatch(/^Sitemap: https?:\/\/\S+\/sitemap\.xml$/m);
  });

  test('the sitemap lists every page in the menu and every case study', async ({ request }) => {
    const body = await (await request.get('/sitemap.xml')).text();
    const paths = [...body.matchAll(/<loc>https?:\/\/[^/<]+([^<]*)<\/loc>/g)].map((m) => m[1] || '/');
    const slugs = await getProjectSlugs();
    expect([...paths].sort()).toEqual([...NAV_ITEMS.map((i) => i.href), ...slugs.map(caseStudyHref)].sort());
  });
});
