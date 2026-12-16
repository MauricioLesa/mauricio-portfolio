import { describe, expect, it } from 'vitest';
import {
  clearedSessionCookies,
  clearedSignInCookie,
  parseSignInCookie,
  readCookie,
  sessionCookies,
  signInCookie,
} from '../../../../src/auth/adapters/inbound/http/auth-cookies.js';
import type { SignInRequest } from '../../../../src/auth/application/start-sign-in.js';

const SIGN_IN: SignInRequest = {
  state: 'state-value',
  codeVerifier: 'v'.repeat(43),
  nonce: 'nonce-value',
  returnTo: '/admin/kanban',
  issuedAt: new Date('2026-12-16T10:00:00.000Z'),
};

/** The value part of a Set-Cookie header. */
const valueOf = (header: string) => header.split(';')[0]!.split('=').slice(1).join('=');

describe('cookie attributes', () => {
  it('sets the session cookie HttpOnly and the CSRF cookie readable, both Secure, Lax, Path=/, no Domain or Max-Age', () => {
    const [sessionCookie, csrfCookie] = sessionCookies('key', 'csrf');
    expect(sessionCookie).toBe('__Host-session=key; Path=/; Secure; SameSite=Lax; HttpOnly');
    expect(csrfCookie).toBe('__Host-csrf=csrf; Path=/; Secure; SameSite=Lax');
  });

  it('sets the sign-in cookie HttpOnly for 10 minutes', () => {
    expect(signInCookie(SIGN_IN)).toMatch(/^__Host-signin=[A-Za-z0-9_-]+; Path=\/; Secure; SameSite=Lax; HttpOnly; Max-Age=600$/);
  });

  it('clears cookies with an empty value and Max-Age=0', () => {
    for (const header of [...clearedSessionCookies(), clearedSignInCookie()]) expect(header).toMatch(/^__Host-[a-z]+=; .*Max-Age=0$/);
  });
});

describe('readCookie', () => {
  it('reads one cookie among others', () => {
    expect(readCookie('a=1; __Host-session=abc; b=2', '__Host-session')).toBe('abc');
  });

  it.each([
    ['no header', undefined],
    ['an absent name', 'a=1'],
    ['an empty value', '__Host-session='],
    ['a duplicated name', '__Host-session=a; __Host-session=b'],
    ['a look-alike name', 'x__Host-session=a'],
    ['an overlong value', `__Host-session=${'a'.repeat(3000)}`],
  ])('treats %s as missing', (_case, header) => {
    expect(readCookie(header, '__Host-session')).toBeUndefined();
  });
});

describe('parseSignInCookie', () => {
  it('reads back what signInCookie wrote', () => {
    expect(parseSignInCookie(valueOf(signInCookie(SIGN_IN)))).toStrictEqual(SIGN_IN);
  });

  it.each([
    ['not base64 JSON', 'not-json'],
    ['an extra field', Buffer.from(JSON.stringify({ ...SIGN_IN, issuedAt: 1, admin: true })).toString('base64url')],
    ['a short verifier', Buffer.from(JSON.stringify({ ...SIGN_IN, issuedAt: 1, codeVerifier: 'short' })).toString('base64url')],
    ['a missing nonce', Buffer.from(JSON.stringify({ ...SIGN_IN, issuedAt: 1, nonce: undefined })).toString('base64url')],
  ])('treats %s as missing', (_case, value) => {
    expect(parseSignInCookie(value)).toBeUndefined();
  });
});
