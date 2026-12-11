/**
 * The prerendered pages bake in the site URL that was set at `npm run build` (canonical, og:url,
 * og:image, JSON-LD). A build without NEXT_PUBLIC_SITE_URL points them all at the local fake-mode
 * fallback (http://localhost:3000), which search engines would treat as the real address of every
 * page. scripts/package-lambda.ts runs this over the build so such a build is never deployed.
 */

const CANONICAL = /<link rel="canonical" href="([^"]+)"/;
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'];

export type PrerenderedPage = { file: string; html: string };

/** Whether any page has a canonical URL: if none does, the build changed shape and the check below proves nothing. */
export function hasCanonicals(pages: PrerenderedPage[]): boolean {
  return pages.some(({ html }) => CANONICAL.test(html));
}

/**
 * One line per page whose canonical URL is on a local host, or on another origin than
 * `expectedSiteUrl` when that is given. Pages without a canonical URL (404, noindex pages) pass.
 */
export function findWrongCanonicals(pages: PrerenderedPage[], expectedSiteUrl?: string): string[] {
  const expectedOrigin = expectedSiteUrl ? new URL(expectedSiteUrl).origin : undefined;
  return pages.flatMap(({ file, html }) => {
    const href = CANONICAL.exec(html)?.[1];
    if (href === undefined) return [];
    const url = new URL(href);
    const local = LOCAL_HOSTNAMES.includes(url.hostname);
    const elsewhere = expectedOrigin !== undefined && url.origin !== expectedOrigin;
    return local || elsewhere ? [`${file}: ${href}`] : [];
  });
}
