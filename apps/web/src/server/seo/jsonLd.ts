import type { Cv, ProjectSummary } from '@/server/content';
import { buildAbsoluteUrl } from '@/server/site-url';
import { OWNER_PROFILES } from '@/shared/profile-links';

// schema.org JSON-LD builders; without a site URL, URLs are undefined and JSON.stringify drops them.

export type JsonLdNode = { '@type': string } & Record<string, unknown>;
export type JsonLdDocument = ReturnType<typeof buildJsonLdGraph>;
export type Breadcrumb = { name: string; path: string };

/** JSON for a JSON-LD script element, with `<`, `>`, `&`, U+2028 and U+2029 escaped so content can't close it. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** One document for every node of a page, under a single schema.org context. */
export function buildJsonLdGraph(...nodes: JsonLdNode[]) {
  return { '@context': 'https://schema.org', '@graph': nodes };
}

/** The site owner as a schema.org Person, with OWNER_PROFILES as `sameAs`. */
export function buildPersonJsonLd(cv: Pick<Cv, 'name' | 'alternateNames' | 'headline'>, siteUrl: string | undefined): JsonLdNode {
  return {
    '@type': 'Person',
    name: cv.name,
    alternateName: cv.alternateNames,
    jobTitle: cv.headline,
    url: buildAbsoluteUrl(siteUrl, '/'),
    sameAs: OWNER_PROFILES.map((profile) => profile.href),
  };
}

/** The site as a schema.org WebSite. */
export function buildWebsiteJsonLd(name: string, siteUrl: string | undefined): JsonLdNode {
  return { '@type': 'WebSite', name, url: buildAbsoluteUrl(siteUrl, '/') };
}

/** A schema.org ProfilePage about `person`. */
export function buildProfilePageJsonLd(person: JsonLdNode, siteUrl: string | undefined, path: string): JsonLdNode {
  return { '@type': 'ProfilePage', url: buildAbsoluteUrl(siteUrl, path), mainEntity: person };
}

/** A case study as a schema.org Article by `author`. */
export function buildCaseStudyJsonLd(
  project: Pick<ProjectSummary, 'title' | 'summary' | 'publishedAt' | 'stack'>,
  author: JsonLdNode,
  siteUrl: string | undefined,
  path: string,
): JsonLdNode {
  const url = buildAbsoluteUrl(siteUrl, path);
  return {
    '@type': 'Article',
    headline: project.title,
    description: project.summary,
    datePublished: project.publishedAt,
    author,
    keywords: project.stack.join(', '),
    url,
    mainEntityOfPage: url,
  };
}

/** A schema.org BreadcrumbList, in the order given. */
export function buildBreadcrumbJsonLd(items: Breadcrumb[], siteUrl: string | undefined): JsonLdNode {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: buildAbsoluteUrl(siteUrl, item.path),
    })),
  };
}

/** A case study's structured data: the article and its breadcrumbs, ending at the case study itself. */
export function buildCaseStudyGraph(
  project: Pick<ProjectSummary, 'title' | 'summary' | 'publishedAt' | 'stack'>,
  author: JsonLdNode,
  siteUrl: string | undefined,
  path: string,
  parents: Breadcrumb[],
): JsonLdDocument {
  return buildJsonLdGraph(
    buildCaseStudyJsonLd(project, author, siteUrl, path),
    buildBreadcrumbJsonLd([...parents, { name: project.title, path }], siteUrl),
  );
}
