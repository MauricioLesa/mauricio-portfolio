import { timingSafeEqual } from 'node:crypto';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** True for methods that can change state, which need the CSRF and Origin checks (FR-036). */
export function isStateChanging(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/** True only when the request's `Origin` is exactly the site's origin; a missing Origin fails. */
export function isAllowedOrigin(origin: string | undefined, siteOrigin: string): boolean {
  return origin === siteOrigin;
}

/** Compares the `X-CSRF-Token` header with the session's token in constant time. */
export function csrfTokenMatches(header: string | undefined, sessionToken: string): boolean {
  if (header === undefined) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(sessionToken);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
