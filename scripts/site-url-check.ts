// Prerendered pages bake in the build's site URL; package-lambda uses this to refuse a localhost or mismatched one.

const CANONICAL_LINK_PATTERN = /<link rel="canonical" href="([^"]+)"/;
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'];

export type PrerenderedPage = { file: string; html: string };

/** Whether any page has a canonical URL; if none does, findWrongCanonicals proves nothing. */
export function hasAnyCanonical(pages: PrerenderedPage[]): boolean {
  return pages.some(({ html }) => CANONICAL_LINK_PATTERN.test(html));
}

/** Lists pages whose canonical URL is local or, when `expectedSiteUrl` is given, on another origin. */
export function findWrongCanonicals(pages: PrerenderedPage[], expectedSiteUrl?: string): string[] {
  const expectedOrigin = expectedSiteUrl ? new URL(expectedSiteUrl).origin : undefined;
  return pages.flatMap(({ file, html }) => {
    const href = CANONICAL_LINK_PATTERN.exec(html)?.[1];
    if (href === undefined) return [];
    const url = new URL(href);
    const isLocalHost = LOCAL_HOSTNAMES.includes(url.hostname);
    const isOtherOrigin = expectedOrigin !== undefined && url.origin !== expectedOrigin;
    return isLocalHost || isOtherOrigin ? [`${file}: ${href}`] : [];
  });
}
