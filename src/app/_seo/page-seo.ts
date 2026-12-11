import 'server-only';
import type { Metadata } from 'next';
import { getCv } from '@/server/content';
import { personJsonLd, type JsonLdNode } from '@/server/seo/jsonLd';
import { getSiteUrl } from '@/server/site-url';
import { pageMetadata, type PageSeo } from './metadata';

// What the pages call: the pure builders plus the content and site URL they need. Most pages are
// prerendered, so their metadata uses the site URL exported before `npm run build`; the Evals page
// renders per request and uses the Lambda's.

/** A page's metadata, with the CV name as the site name. */
export async function metadataFor(page: PageSeo): Promise<Metadata> {
  const cv = await getCv();
  return pageMetadata(page, cv.name);
}

/** The site owner as a schema.org Person, for the structured data of the profile pages and case studies. */
export async function getPersonJsonLd(): Promise<JsonLdNode> {
  return personJsonLd(await getCv(), getSiteUrl());
}
