import { describe, expect, it } from 'vitest';
import * as adminAuth from '../../../src/shared/admin-auth';

const { ADMIN_PATH, CSRF_COOKIE, LOGIN_URL, loginUrl, logoutResponse, readCookie } = adminAuth;

// The one place the literal values are written: they must match the API (contracts/api-stages-1-2.md).
// Every other test uses the constants, so a deliberate route change is made here and in the API only.
describe('admin routes and cookies', () => {
  it('match the API contract', () => {
    expect({
      ADMIN_PATH: adminAuth.ADMIN_PATH,
      SIGNED_OUT_PATH: adminAuth.SIGNED_OUT_PATH,
      SIGN_IN_FAILED_REASON: adminAuth.SIGN_IN_FAILED_REASON,
      LOGIN_URL: adminAuth.LOGIN_URL,
      CALLBACK_URL: adminAuth.CALLBACK_URL,
      SESSION_URL: adminAuth.SESSION_URL,
      LOGOUT_URL: adminAuth.LOGOUT_URL,
      SESSION_COOKIE: adminAuth.SESSION_COOKIE,
      CSRF_COOKIE: adminAuth.CSRF_COOKIE,
      CSRF_HEADER: adminAuth.CSRF_HEADER,
    }).toStrictEqual({
      ADMIN_PATH: '/admin',
      SIGNED_OUT_PATH: '/admin/signed-out',
      SIGN_IN_FAILED_REASON: 'signin_failed',
      LOGIN_URL: '/api/auth/login',
      CALLBACK_URL: '/api/auth/callback',
      SESSION_URL: '/api/auth/session',
      LOGOUT_URL: '/api/auth/logout',
      SESSION_COOKIE: '__Host-session',
      CSRF_COOKIE: '__Host-csrf',
      CSRF_HEADER: 'X-CSRF-Token',
    });
  });
});

describe('logoutResponse', () => {
  it('accepts an https logout URL', () => {
    expect(logoutResponse.safeParse({ logoutUrl: 'https://login.example.amazoncognito.com/logout?client_id=c' }).success).toBe(true);
  });

  it.each(['http://login.example.com/logout', 'javascript:alert(1)', '/admin', '//evil.example/logout', ''])(
    'refuses %j, so the page never navigates there',
    (logoutUrl) => {
      expect(logoutResponse.safeParse({ logoutUrl }).success).toBe(false);
    },
  );
});

describe('readCookie', () => {
  it('finds a cookie among others, keeping any = in its value', () => {
    expect(readCookie(`a=1; ${CSRF_COOKIE}=ab=c; b=2`, CSRF_COOKIE)).toBe('ab=c');
  });

  it('is undefined when the cookie is missing or the string is empty', () => {
    expect(readCookie('a=1', CSRF_COOKIE)).toBeUndefined();
    expect(readCookie('', CSRF_COOKIE)).toBeUndefined();
  });
});

describe('loginUrl', () => {
  it('encodes the return path as one query value', () => {
    expect(loginUrl(`${ADMIN_PATH}/a b&c`)).toBe(`${LOGIN_URL}?returnTo=${encodeURIComponent(ADMIN_PATH)}%2Fa+b%26c`);
    expect(loginUrl()).toBe(`${LOGIN_URL}?returnTo=${encodeURIComponent(ADMIN_PATH)}`);
  });
});
