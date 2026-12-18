import { z } from 'zod';
import { base64UrlLength } from '../../../../shared/domain/encoding.js';
import { safeReturnTo } from '../../../domain/return-to.js';
import { RANDOM_VALUE_BYTES, type SignInRequest } from '../../../application/start-sign-in.js';

/** The browser session's secret key (contract: Cookies). */
export const SESSION_COOKIE = '__Host-session';
/** The CSRF token the admin UI reads and sends back in `X-CSRF-Token`. */
export const CSRF_COOKIE = '__Host-csrf';
/** The sign-in in progress: state, PKCE verifier, nonce, return path and issue time. */
export const SIGN_IN_COOKIE = '__Host-signin';

const SIGN_IN_MAX_AGE_SECONDS = 600;
const MAX_COOKIE_VALUE_LENGTH = 2048;

/** Exactly what `StartSignIn` makes for state, nonce and verifier: its random bytes as unpadded base64url. */
const randomValue = z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${base64UrlLength(RANDOM_VALUE_BYTES)}}$`));

const signInCookieSchema = z.strictObject({
  state: randomValue,
  codeVerifier: randomValue,
  nonce: randomValue,
  returnTo: z.string().refine((path) => safeReturnTo(path) === path),
  issuedAt: z.number().int().nonnegative(),
});

/** Reads one cookie from a `Cookie` header; a name sent twice counts as missing, so a planted duplicate can't win. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const values = header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  const [value] = values;
  if (values.length !== 1 || value === undefined || value === '' || value.length > MAX_COOKIE_VALUE_LENGTH) return undefined;
  return value;
}

/** A `Set-Cookie` value with the attributes every auth cookie shares: Secure, Path=/, no Domain, SameSite=Lax. */
function cookie(name: string, value: string, options: { httpOnly: boolean; maxAgeSeconds?: number }): string {
  const parts = [`${name}=${value}`, 'Path=/', 'Secure', 'SameSite=Lax'];
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.maxAgeSeconds !== undefined) parts.push(`Max-Age=${options.maxAgeSeconds}`);
  return parts.join('; ');
}

/** The session and CSRF cookies; no Max-Age, since the server enforces expiry. */
export function sessionCookies(sessionKey: string, csrfToken: string): string[] {
  return [cookie(SESSION_COOKIE, sessionKey, { httpOnly: true }), cookie(CSRF_COOKIE, csrfToken, { httpOnly: false })];
}

/** Cookies that delete the session and CSRF cookies. */
export function clearedSessionCookies(): string[] {
  return [cookie(SESSION_COOKIE, '', { httpOnly: true, maxAgeSeconds: 0 }), cookie(CSRF_COOKIE, '', { httpOnly: false, maxAgeSeconds: 0 })];
}

/** The sign-in cookie, valid for 10 minutes. */
export function signInCookie(signIn: SignInRequest): string {
  const payload = { ...signIn, issuedAt: signIn.issuedAt.getTime() };
  return cookie(SIGN_IN_COOKIE, Buffer.from(JSON.stringify(payload)).toString('base64url'), {
    httpOnly: true,
    maxAgeSeconds: SIGN_IN_MAX_AGE_SECONDS,
  });
}

/** The cookie that deletes the sign-in cookie; sent by every callback, whatever the outcome. */
export function clearedSignInCookie(): string {
  return cookie(SIGN_IN_COOKIE, '', { httpOnly: true, maxAgeSeconds: 0 });
}

/** Parses the sign-in cookie strictly; anything malformed counts as missing. */
export function parseSignInCookie(value: string | undefined): SignInRequest | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = signInCookieSchema.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    return parsed.success ? { ...parsed.data, issuedAt: new Date(parsed.data.issuedAt) } : undefined;
  } catch {
    return undefined;
  }
}
