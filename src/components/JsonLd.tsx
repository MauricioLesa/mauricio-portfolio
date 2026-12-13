import { serializeJsonLd, type JsonLdDocument } from '@/server/seo/jsonLd';

/** Structured data for search engines, rendered on the server; serializeJsonLd keeps content from closing the element. */
export function JsonLd({ data }: { data: JsonLdDocument }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
