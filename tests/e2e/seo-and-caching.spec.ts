import { expect, test } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getProjectSlugs } from '../../src/server/content';
import { API_CACHE_CONTROL, EVALS_CACHE_CONTROL, PAGE_CACHE_CONTROL } from '../../src/shared/cache';
import { caseStudyHref } from './helpers/paths';

// T048: CloudFront caches what the origin's Cache-Control allows, so these headers are the cache
// policy. Plus robots.txt and the sitemap.

/** Menu pages other epics build; until they merge these URLs are 404s. Remove each one as it lands. */
const NOT_BUILT_YET = new Set(['/guardrails', '/how-i-work-with-ai', '/architecture']);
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
    const pages = NAV_ITEMS.map((item) => item.href).filter((href) => !NOT_BUILT_YET.has(href) && !OWN_POLICY.has(href));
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
