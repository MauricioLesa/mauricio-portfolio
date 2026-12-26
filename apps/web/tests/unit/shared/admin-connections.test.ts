import { describe, expect, it } from 'vitest';
import * as adminConnections from '../../../src/shared/admin-connections';

const { connectUrl, revokeUrl, sameOriginUrl } = adminConnections;
const SITE = 'https://site.example';

// The one place the literal values are written: they must match the API's routes.
describe('app connection routes', () => {
  it('match the API', () => {
    expect([adminConnections.CONNECT_API_PATH, adminConnections.CONNECTIONS_URL]).toStrictEqual(['/api/auth/connect', '/api/v1/connections']);
    expect(connectUrl('uid-1')).toBe('/api/auth/connect/uid-1');
    expect(connectUrl('uid-1', 'approve')).toBe('/api/auth/connect/uid-1/approve');
    expect(revokeUrl('c-1')).toBe('/api/v1/connections/c-1/revoke');
  });

  it('encode an id so it stays one path segment', () => {
    expect(connectUrl('../logout')).toBe('/api/auth/connect/..%2Flogout');
    expect(revokeUrl('a/b?c')).toBe('/api/v1/connections/a%2Fb%3Fc/revoke');
  });
});

describe('sameOriginUrl', () => {
  it('keeps an address on the site, absolute or relative', () => {
    expect(sameOriginUrl(`${SITE}/api/auth/oauth/auth/uid-1`, SITE)).toBe(`${SITE}/api/auth/oauth/auth/uid-1`);
    expect(sameOriginUrl('/api/auth/oauth/auth/uid-1', SITE)).toBe(`${SITE}/api/auth/oauth/auth/uid-1`);
  });

  it('refuses another origin, another scheme, a protocol-relative address and a script URL', () => {
    for (const redirectTo of ['https://evil.example/x', 'http://site.example/x', '//evil.example/x', 'javascript:alert(1)', 'https://site.example.evil.example/']) {
      expect(sameOriginUrl(redirectTo, SITE), redirectTo).toBeUndefined();
    }
  });
});
