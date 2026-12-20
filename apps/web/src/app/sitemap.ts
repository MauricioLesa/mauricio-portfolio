import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { NAV_ITEMS } from '@/components/nav-items';
import { buildAbsoluteUrl, getSiteUrl } from '@/server/site-url';
import { getProjects } from '@/server/content';
import { caseStudyHref } from '@/shared/paths';

// T048: every page in the menu and every case study. Rendered per request (then cached by
// CloudFront for a day, see next.config.ts) because the site URL is a Lambda setting, unknown at
// build time. Without a site URL there are no absolute URLs to list, so the sitemap is empty.
// Each URL equals its page's canonical URL when the build and the Lambda share NEXT_PUBLIC_SITE_URL.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const siteUrl = getSiteUrl();
  if (!siteUrl) return [];
  const projects = await getProjects();
  return [
    ...NAV_ITEMS.map((item) => ({ url: buildAbsoluteUrl(siteUrl, item.href) })),
    ...projects.map((p) => ({ url: buildAbsoluteUrl(siteUrl, caseStudyHref(p.slug)), lastModified: p.publishedAt })),
  ];
}
