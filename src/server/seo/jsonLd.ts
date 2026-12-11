import type { Cv, ProjectSummary } from '@/server/content';
import { absoluteUrl } from '@/server/site-url';

// schema.org structured data (JSON-LD) for search engines. Every builder that needs a URL takes the
// site URL and a path; without a site URL the URL is left out (JSON.stringify drops undefined).

export type JsonLdNode = { '@type': string } & Record<string, unknown>;
export type JsonLdDocument = ReturnType<typeof jsonLdGraph>;
export type Breadcrumb = { name: string; path: string };

/**
 * JSON for a `<script type="application/ld+json">` element. JSON.stringify alone would let content
 * containing `</script>` end the element, so `<`, `>` and `&` become \u escapes, as do U+2028 and
 * U+2029. The escapes are valid JSON and can only occur inside strings, so the data is unchanged.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** One document for every node of a page, under a single schema.org context. */
export function jsonLdGraph(...nodes: JsonLdNode[]) {
  return { '@context': 'https://schema.org', '@graph': nodes };
}

/**
 * The site owner as a schema.org Person: the name, its other spellings, the headline as job title
 * and the site. No `sameAs` until the content has profile links (LinkedIn, GitHub).
 */
export function personJsonLd(cv: Pick<Cv, 'name' | 'alternateNames' | 'headline'>, siteUrl: string | undefined): JsonLdNode {
  return {
    '@type': 'Person',
    name: cv.name,
    alternateName: cv.alternateNames,
    jobTitle: cv.headline,
    url: absoluteUrl(siteUrl, '/'),
  };
}

export function websiteJsonLd(name: string, siteUrl: string | undefined): JsonLdNode {
  return { '@type': 'WebSite', name, url: absoluteUrl(siteUrl, '/') };
}

export function profilePageJsonLd(person: JsonLdNode, siteUrl: string | undefined, path: string): JsonLdNode {
  return { '@type': 'ProfilePage', url: absoluteUrl(siteUrl, path), mainEntity: person };
}

export function caseStudyJsonLd(
  project: Pick<ProjectSummary, 'title' | 'summary' | 'publishedAt' | 'stack'>,
  author: JsonLdNode,
  siteUrl: string | undefined,
  path: string,
): JsonLdNode {
  const url = absoluteUrl(siteUrl, path);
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

export function breadcrumbJsonLd(items: Breadcrumb[], siteUrl: string | undefined): JsonLdNode {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(siteUrl, item.path),
    })),
  };
}

/** A case study's structured data: the article and its breadcrumbs, ending at the case study itself. */
export function caseStudyGraph(
  project: Pick<ProjectSummary, 'title' | 'summary' | 'publishedAt' | 'stack'>,
  author: JsonLdNode,
  siteUrl: string | undefined,
  path: string,
  parents: Breadcrumb[],
): JsonLdDocument {
  return jsonLdGraph(
    caseStudyJsonLd(project, author, siteUrl, path),
    breadcrumbJsonLd([...parents, { name: project.title, path }], siteUrl),
  );
}
