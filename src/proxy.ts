import { NextResponse, type NextRequest } from 'next/server';
import { getProjectSlugs } from '@/server/content';

// T030 (real 404s): with Cache Components on, an unknown case-study slug renders at request time
// and its notFound() comes after streaming has started, so the response was a 200 (a "soft 404")
// that CloudFront would cache for a day. Checking the slug here, before rendering, lets Next.js
// answer with its normal 404 page.
//
// The slug list comes from the content module, the same source as generateStaticParams. That
// works because the proxy runs in the same Node.js server as the pages (output: "standalone" on
// Lambda), where content/ is packaged; it would not on a separately deployed edge proxy.

const PROJECTS_PREFIX = '/projects/';

/** A path no route matches, so Next.js renders the root not-found page with a 404 status. */
const NOT_FOUND_PATH = '/_unknown-project';

/** Content only changes with a deploy, so the list is read once per server process. */
let knownSlugs: Promise<Set<string>> | undefined;

function slugSet(): Promise<Set<string>> {
  knownSlugs ??= getProjectSlugs().then(
    (slugs) => new Set(slugs),
    (error: unknown) => {
      knownSlugs = undefined; // try again on the next request instead of caching the failure
      throw error;
    },
  );
  return knownSlugs;
}

/** The slug in the URL, or null when its percent-encoding is malformed (decodeURIComponent throws). */
function slugOf(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname.slice(PROJECTS_PREFIX.length));
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const slug = slugOf(request.nextUrl.pathname);
  if (slug !== null && (await slugSet()).has(slug)) return NextResponse.next();
  return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
}

export const config = {
  // One segment under PROJECTS_PREFIX: the case-study pages (the list page /projects isn't
  // matched). It must be a literal: Next.js reads the matcher statically at build time.
  matcher: '/projects/:slug',
};
