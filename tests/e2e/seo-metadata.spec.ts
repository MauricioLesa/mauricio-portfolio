import { expect, test, type Page } from '@playwright/test';
import { NAV_ITEMS } from '../../src/components/nav-items';
import { getCv, getProjectSlugs } from '../../src/server/content';
import { CV_PDF } from '../../src/shared/cv';
import { OWNER_PROFILES } from '../../src/shared/profile-links';
import { caseStudyHref } from './helpers/paths';

// T130-T135: the HTML as a crawler that runs no scripts sees it; stands in for Lighthouse's SEO audits.

test.use({ javaScriptEnabled: false });
test.skip(({ isMobile }) => isMobile, 'crawler checks do not depend on the viewport');

/** The schema.org types each page's JSON-LD must declare; pages not listed have none. */
async function getExpectedJsonLdTypes(): Promise<Map<string, string[]>> {
  const slugs = await getProjectSlugs();
  return new Map([
    ['/', ['WebSite', 'ProfilePage']],
    ['/about', ['ProfilePage']],
    ...slugs.map((slug): [string, string[]] => [caseStudyHref(slug), ['Article', 'BreadcrumbList']]),
  ]);
}

/** Every page meant for search results: the menu pages and the case studies. */
async function listIndexablePaths(): Promise<string[]> {
  const slugs = await getProjectSlugs();
  return [...NAV_ITEMS.map((item) => item.href), ...slugs.map(caseStudyHref)];
}

/** The sitemap's URLs by path, so each page's canonical URL can be compared with its entry. */
async function fetchSitemapUrls(page: Page): Promise<Map<string, string>> {
  const body = await (await page.request.get('/sitemap.xml')).text();
  const urls = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  return new Map(urls.map((url) => [new URL(url).pathname, url]));
}

/** Elements matching `selector` inside the page's head. */
const findInHead = (page: Page, selector: string) => page.locator(`head ${selector}`);
/** The content of the head meta tag with the given name or property. */
const readMetaContent = (page: Page, attr: 'name' | 'property', key: string) =>
  findInHead(page, `meta[${attr}="${key}"]`).getAttribute('content');

type JsonLdGraph = { '@context': string; '@graph': Array<{ '@type': string } & Record<string, unknown>> };

/** Every JSON-LD document on the page, parsed. */
async function readJsonLd(page: Page): Promise<JsonLdGraph[]> {
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  return scripts.map((text) => JSON.parse(text) as JsonLdGraph);
}

test.describe('Search and link-preview metadata', () => {
  test('every indexable page has its own title, description, canonical URL and preview tags', async ({ page }) => {
    const sitemap = await fetchSitemapUrls(page);
    const expectedTypes = await getExpectedJsonLdTypes();
    const caseStudyPaths = new Set((await getProjectSlugs()).map(caseStudyHref));
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const path of await listIndexablePaths()) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);

      await expect(page.locator('html'), path).toHaveAttribute('lang', 'en');
      await expect(findInHead(page, 'meta[name="viewport"]'), path).toHaveCount(1);
      await expect(findInHead(page, 'meta[name="robots"]'), `${path} is indexable`).toHaveCount(0);

      const title = await page.title();
      expect(title, path).not.toBe('');
      expect(titles.has(title), `${path} title "${title}" is unique`).toBe(false);
      titles.add(title);

      const description = (await readMetaContent(page, 'name', 'description')) ?? '';
      // Search results show about 160 characters; case-study summaries may run to the schema's 200.
      expect(description.length, `${path} description length`).toBeGreaterThanOrEqual(50);
      expect(description.length, `${path} description length`).toBeLessThanOrEqual(200);
      expect(descriptions.has(description), `${path} description is unique`).toBe(false);
      descriptions.add(description);

      const canonical = await findInHead(page, 'link[rel="canonical"]').getAttribute('href');
      expect(canonical, `${path} canonical is its sitemap URL`).toBe(sitemap.get(path));

      expect(await readMetaContent(page, 'property', 'og:url'), path).toBe(canonical);
      expect(await readMetaContent(page, 'property', 'og:title'), path).toBe(title);
      expect(await readMetaContent(page, 'property', 'og:description'), path).toBe(description);
      expect(await readMetaContent(page, 'property', 'og:type'), path).toBe(caseStudyPaths.has(path) ? 'article' : 'website');
      const ogImage = await readMetaContent(page, 'property', 'og:image');
      expect(ogImage, path).toBe(new URL('/opengraph-image', canonical!).href);
      expect(await readMetaContent(page, 'name', 'twitter:card'), path).toBe('summary_large_image');
      expect(await readMetaContent(page, 'name', 'twitter:image'), path).toBe(ogImage);

      await expect(page.locator('h1'), `${path} has one h1`).toHaveCount(1);
      await expect(page.locator('img:not([alt])'), `${path} images have alt text`).toHaveCount(0);
      for (const svg of await page.locator('svg[role="img"]').all()) {
        expect(await svg.evaluate((el) => el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')), path).toBe(true);
      }

      const types = (await readJsonLd(page)).flatMap((doc) => {
        expect(doc['@context'], path).toBe('https://schema.org');
        return doc['@graph'].map((node) => node['@type']);
      });
      expect(types, `${path} JSON-LD types`).toEqual(expectedTypes.get(path) ?? []);
    }
  });

  // Which pages the sitemap lists is checked in seo-and-caching.spec.ts.
  test('the sitemap gives each case study its publish date', async ({ page }) => {
    const body = await (await page.request.get('/sitemap.xml')).text();
    for (const slug of await getProjectSlugs()) {
      expect(body, slug).toMatch(new RegExp(`${caseStudyHref(slug)}</loc>\\s*<lastmod>\\d{4}-\\d{2}-\\d{2}`));
    }
  });

  test('the name is findable with and without the tilde, and the h1 stays the plain name', async ({ page }) => {
    const cv = await getCv();
    await page.goto('/');
    expect(await page.title()).toMatch(/Leaño/);
    expect(await page.title()).toMatch(/Leano/);
    await expect(page.locator('h1')).toHaveText(cv.name);

    const [doc] = await readJsonLd(page);
    const person = doc!['@graph'].find((node) => node['@type'] === 'ProfilePage')!.mainEntity as Record<string, unknown>;
    expect(person).toMatchObject({ '@type': 'Person', name: cv.name, jobTitle: cv.headline });
    expect(person.alternateName).toEqual(expect.arrayContaining(['Mauricio Leaño', 'Mauricio Leano']));
    expect(person.sameAs).toEqual(OWNER_PROFILES.map((profile) => profile.href));
  });

  test('a case study is an article by the site owner, with breadcrumbs back to Projects', async ({ page }) => {
    const [slug] = await getProjectSlugs();
    await page.goto(caseStudyHref(slug!));
    const nodes = (await readJsonLd(page)).flatMap((doc) => doc['@graph']);
    const article = nodes.find((node) => node['@type'] === 'Article')!;
    expect(article.headline).toBe(await page.locator('h1').textContent());
    expect(article.author).toMatchObject({ '@type': 'Person', name: (await getCv()).name });
    const crumbs = nodes.find((node) => node['@type'] === 'BreadcrumbList')!.itemListElement as Array<{ name: string }>;
    expect(crumbs.map((c) => c.name)).toEqual(['Home', 'Projects', article.headline]);
  });

  test('the preview image is a 1200x630 PNG', async ({ request }) => {
    const response = await request.get('/opengraph-image');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/png');
    const png = await response.body();
    // Width and height sit at bytes 16 and 20 of the PNG's IHDR header.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});

test.describe('What search engines may index', () => {
  test('the 404 page is noindex and has no canonical URL', async ({ page }) => {
    await page.goto('/no-such-page');
    expect(await readMetaContent(page, 'name', 'robots')).toMatch(/noindex/);
    await expect(findInHead(page, 'link[rel="canonical"]')).toHaveCount(0);
  });

  test('API responses carry X-Robots-Tag: noindex', async ({ request }) => {
    const response = await request.post('/api/chat', { data: {} });
    expect(response.headers()['x-robots-tag']).toBe('noindex');
  });

  test('the CV PDF may be indexed', async ({ request }) => {
    const response = await request.get(CV_PDF.href);
    expect(response.status()).toBe(200);
    expect(response.headers()['x-robots-tag']).toBeUndefined();
    const robots = await (await request.get('/robots.txt')).text();
    const disallowed = [...robots.matchAll(/^Disallow: (\S+)/gm)].map((match) => match[1]!);
    expect(disallowed.filter((prefix) => CV_PDF.href.startsWith(prefix))).toEqual([]);
  });
});
