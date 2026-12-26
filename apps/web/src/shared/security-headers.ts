// T060 (FR-006): the Content-Security-Policy and the other security headers. Shared by next.config.ts,
// the proxy (the admin nonce policy) and their tests.
//
// Public pages are prerendered and cached at the CDN, and Next.js inlines each page's data as
// scripts whose content changes with every page and build, so their policy allows inline scripts
// and keeps every other directive strict. The admin pages are never cached, so they render per
// request with a nonce and allow no inline script without one.

import { ADMIN_CONNECT_PATH, ADMIN_PATH, SIGNED_OUT_PATH } from './admin-auth';

const isDev = process.env.NODE_ENV === 'development';

export const CONTENT_SECURITY_POLICY_HEADER = 'Content-Security-Policy';

/** The Referrer-Policy of the admin pages and the API: they send no referrer at all. */
export const NO_REFERRER_POLICY = 'no-referrer';

/** React's dev tools evaluate code, so `next dev` needs eval; production never does. */
const devScriptSources = isDev ? ["'unsafe-eval'"] : [];

/** The Next.js dev overlay injects inline styles; production pages have none. */
const devStyleSources = isDev ? ["'unsafe-inline'"] : [];

/**
 * React's fixed shell-time script (`requestAnimationFrame(function(){$RT=performance.now()});`),
 * written into the prerendered admin shell before any request, so it can't carry the nonce.
 */
const REACT_SHELL_TIME_SCRIPT_HASH = "'sha256-7mu4H06fwDCjmnxxr/xNHyuQC6pLTHr4M2E4jXw5WZs='";

/** One directive: its name, then its sources. */
function directive(name: string, sources: readonly string[]): string {
  return [name, ...sources].join(' ');
}

/** Directives every page shares: same-origin sources only, no plugins, no <base>, no framing. */
const SHARED_DIRECTIVES = [
  directive('default-src', ["'self'"]),
  directive('style-src', ["'self'", ...devStyleSources]),
  directive('img-src', ["'self'", 'data:']),
  directive('font-src', ["'self'"]),
  directive('connect-src', ["'self'"]),
  directive('object-src', ["'none'"]),
  directive('base-uri', ["'none'"]),
  directive('form-action', ["'self'"]),
  directive('frame-ancestors', ["'none'"]),
];

/** The fixed policy of every public page, which keeps them cacheable. */
export const PUBLIC_CONTENT_SECURITY_POLICY = [
  directive('script-src', ["'self'", "'unsafe-inline'", ...devScriptSources]),
  ...SHARED_DIRECTIVES,
].join('; ');

/** The pages (src/app/admin) that render per request under the admin nonce policy; src/proxy.ts sets it. */
export const ADMIN_NONCE_PATHS: readonly string[] = [ADMIN_PATH, SIGNED_OUT_PATH];

/** True for ADMIN_NONCE_PATHS and for an approval page, ADMIN_CONNECT_PATH followed by one segment. */
export function isAdminNoncePath(pathname: string): boolean {
  if (ADMIN_NONCE_PATHS.includes(pathname)) return true;
  const id = pathname.startsWith(`${ADMIN_CONNECT_PATH}/`) ? pathname.slice(ADMIN_CONNECT_PATH.length + 1) : '';
  return id !== '' && !id.includes('/');
}

/** The admin policy: scripts from the site, or inline only with this request's nonce. */
export function adminContentSecurityPolicy(nonce: string): string {
  return [
    directive('script-src', ["'self'", `'nonce-${nonce}'`, REACT_SHELL_TIME_SCRIPT_HASH, ...devScriptSources]),
    ...SHARED_DIRECTIVES,
  ].join('; ');
}

/**
 * API responses are data, never documents: nothing may load from or frame them. The API origin
 * sends the same value (apps/api/src/platform/http/api-response-headers.middleware.ts).
 */
export const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

/** Headers every response carries, whatever its path. */
export const SITE_SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Two years, without includeSubDomains: other hosts of a future custom domain decide for themselves.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
] as const;
