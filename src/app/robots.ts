import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { buildAbsoluteUrl, getSiteUrl } from '@/server/site-url';

// T048: crawl every page, never the API. Rendered per request (then cached by CloudFront for a
// day, see next.config.ts) because the site URL is a Lambda setting, unknown at build time.
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const siteUrl = getSiteUrl();
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    ...(siteUrl && { sitemap: buildAbsoluteUrl(siteUrl, '/sitemap.xml') }),
  };
}
