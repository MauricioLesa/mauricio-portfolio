import { describe, expect, it } from 'vitest';
import { loginUrl, logoutResponse, readCookie } from '../../../src/shared/admin-auth';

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
    expect(readCookie('a=1; __Host-csrf=ab=c; b=2', '__Host-csrf')).toBe('ab=c');
  });

  it('is undefined when the cookie is missing or the string is empty', () => {
    expect(readCookie('a=1', '__Host-csrf')).toBeUndefined();
    expect(readCookie('', '__Host-csrf')).toBeUndefined();
  });
});

describe('loginUrl', () => {
  it('encodes the return path as one query value', () => {
    expect(loginUrl('/admin/a b&c')).toBe('/api/auth/login?returnTo=%2Fadmin%2Fa+b%26c');
    expect(loginUrl()).toBe('/api/auth/login?returnTo=%2Fadmin');
  });
});
