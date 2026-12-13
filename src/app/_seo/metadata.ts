import type { Metadata } from 'next';
import type { Cv } from '@/server/content';

// Next.js Metadata builders; outside src/server/ because they build Next.js types (T004).

/** Open Graph's name for the language of `<html lang="en">` in layout.tsx; change both together. */
export const OG_LOCALE = 'en_US';

/** The CV fields the site-wide metadata uses. */
type SiteOwner = Pick<Cv, 'name' | 'headline'>;

/** What one page says about itself to search engines and link previews. */
export type PageSeo = {
  /** The page's path, such as `/about`. Its canonical URL is this path under metadataBase. */
  path: string;
  /** A plain title gets the site name appended (the root title template); `absolute` is used as written. */
  title: string | { absolute: string };
  description: string;
  /** Makes the page an Open Graph article (the case studies). */
  publishedTime?: string;
};

/** The preview image from src/app/opengraph-image.tsx; pages that set openGraph must name it themselves. */
export const OG_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: "The site owner's name and headline",
};

/** The page title with the site name, as browsers, search results and link previews show it. */
export function appendSiteName(title: string, siteName: string): string {
  return `${title} · ${siteName}`;
}

/** A page's title, description, canonical URL, Open Graph and Twitter card. */
export function buildPageMetadata(page: PageSeo, siteName: string): Metadata {
  const fullTitle = typeof page.title === 'string' ? appendSiteName(page.title, siteName) : page.title.absolute;
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      ...(page.publishedTime ? { type: 'article', publishedTime: page.publishedTime } : { type: 'website' }),
      url: page.path,
      title: fullTitle,
      description: page.description,
      siteName,
      locale: OG_LOCALE,
      images: [OG_IMAGE],
    },
    twitter: { card: 'summary_large_image', title: fullTitle, description: page.description, images: [OG_IMAGE] },
  };
}

/** The owner's name and headline: the title of pages without one of their own. */
export function buildDefaultTitle(cv: SiteOwner): string {
  return `${cv.name} · ${cv.headline}`;
}

type RootMetadataInput = {
  cv: SiteOwner;
  siteUrl: string | undefined;
  googleSiteVerification?: string;
};

/** The root layout's metadata; without a site URL, Next.js resolves page URLs against localhost. */
export function buildRootMetadata({ cv, siteUrl, googleSiteVerification }: RootMetadataInput): Metadata {
  return {
    metadataBase: siteUrl === undefined ? undefined : new URL(siteUrl),
    title: { default: buildDefaultTitle(cv), template: appendSiteName('%s', cv.name) },
    description: cv.headline,
    applicationName: cv.name,
    authors: [{ name: cv.name, url: siteUrl }],
    creator: cv.name,
    openGraph: { type: 'website', siteName: cv.name, locale: OG_LOCALE },
    twitter: { card: 'summary_large_image' },
    ...(googleSiteVerification && { verification: { google: googleSiteVerification } }),
  };
}
