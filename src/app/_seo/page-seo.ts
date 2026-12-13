import 'server-only';
import type { Metadata } from 'next';
import { getCv } from '@/server/content';
import { buildPersonJsonLd, type JsonLdNode } from '@/server/seo/jsonLd';
import { getSiteUrl } from '@/server/site-url';
import { buildPageMetadata, type PageSeo } from './metadata';

/** A page's metadata, with the CV name as the site name. */
export async function getPageMetadata(page: PageSeo): Promise<Metadata> {
  const cv = await getCv();
  return buildPageMetadata(page, cv.name);
}

/** The site owner as a schema.org Person, for the structured data of the profile pages and case studies. */
export async function getPersonJsonLd(): Promise<JsonLdNode> {
  return buildPersonJsonLd(await getCv(), getSiteUrl());
}
