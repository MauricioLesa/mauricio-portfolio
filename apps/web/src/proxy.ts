import { NextResponse, type NextRequest } from 'next/server';
import { getProjectSlugs } from '@/server/content';
import { CONTENT_SECURITY_POLICY_HEADER, adminContentSecurityPolicy, isAdminNoncePath } from '@/shared/security-headers';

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

/** 128 random bits, base64: what CSP expects of a nonce. */
function newNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
}

/**
 * T060 (FR-006): the admin pages get a fresh nonce per request. Next.js reads it from the request's
 * Content-Security-Policy header and puts it on the scripts it renders; the browser gets the same policy.
 */
function withAdminNonce(request: NextRequest): NextResponse {
  const policy = adminContentSecurityPolicy(newNonce());
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(CONTENT_SECURITY_POLICY_HEADER, policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  // Replaces the public policy next.config.ts sets on every page.
  response.headers.set(CONTENT_SECURITY_POLICY_HEADER, policy);
  return response;
}

/** Gives the admin pages their nonce policy, and sends unknown case-study slugs to the 404 page. */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isAdminNoncePath(pathname)) return withAdminNonce(request);
  const slug = slugOf(pathname);
  if (slug !== null && (await slugSet()).has(slug)) return NextResponse.next();
  return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
}

export const config = {
  // The case-study pages (one segment under PROJECTS_PREFIX; the list page /projects isn't matched)
  // and the admin pages isAdminNoncePath names. Literals: Next.js reads the matcher statically at build time.
  matcher: ['/projects/:slug', '/admin', '/admin/signed-out', '/admin/connect/:id'],
};
