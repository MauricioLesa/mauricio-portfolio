import { z } from './zod';

// The API's sign-in routes and cookies as the admin pages use them (contract: api-stages-1-2.md, Stage 2).

export const ADMIN_PATH = '/admin';
export const SIGNED_OUT_PATH = '/admin/signed-out';
/** Where the OAuth server sends the admin to approve an app: this path, then the request's id. */
export const ADMIN_CONNECT_PATH = '/admin/connect';
/** The `reason` the API's callback adds to SIGNED_OUT_PATH when a sign-in fails. */
export const SIGN_IN_FAILED_REASON = 'signin_failed';
export const LOGIN_URL = '/api/auth/login';
export const CALLBACK_URL = '/api/auth/callback';
export const SESSION_URL = '/api/auth/session';
export const LOGOUT_URL = '/api/auth/logout';
export const SESSION_COOKIE = '__Host-session';
export const CSRF_COOKIE = '__Host-csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

/** The sign-in URL that comes back to the given admin path. */
export function loginUrl(returnTo: string = ADMIN_PATH): string {
  return `${LOGIN_URL}?${new URLSearchParams({ returnTo })}`;
}

/** `GET /api/auth/session` when signed in. */
export const sessionResponse = z.object({
  user: z.object({ email: z.string() }),
  role: z.string(),
  expiresAt: z.iso.datetime(),
});

export type AdminSession = z.infer<typeof sessionResponse>;

/** `POST /api/auth/logout`: Cognito's logout URL, which ends its own sign-in session too. */
export const logoutResponse = z.object({ logoutUrl: z.url({ protocol: /^https$/ }) });

/** The value of one cookie from a `document.cookie` string, or undefined. */
export function readCookie(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}
