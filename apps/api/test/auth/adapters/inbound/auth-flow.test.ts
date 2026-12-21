import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SITE_ORIGIN, setCookies, startTestApp } from '../../../fakes/test-app.js';

let testApp: Awaited<ReturnType<typeof startTestApp>>;

beforeEach(async () => {
  testApp = await startTestApp();
});

afterEach(async () => {
  await testApp.app.close();
});

describe('GET /api/auth/login', () => {
  it('sets only the sign-in cookie and redirects to the provider', async () => {
    const response = await testApp.send('/api/auth/login?returnTo=/admin/kanban');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toMatch(/^https:\/\/auth\.example\/oauth2\/authorize\?/);
    expect([...setCookies(response).keys()]).toStrictEqual(['__Host-signin']);
    expect(testApp.sessionStore.sessions.size).toBe(0);
  });

  it.each([
    ['an unknown parameter', '?returnTo=/admin&debug=1'],
    ['a repeated returnTo', '?returnTo=/admin&returnTo=/admin/jobs'],
    ['a returnTo over 512 characters', `?returnTo=/admin/${'a'.repeat(512)}`],
  ])('answers 400 invalid_query to %s, with no cookie (FR-037)', async (_case, query) => {
    const response = await testApp.send(`/api/auth/login${query}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: 'invalid_query' });
    expect(setCookies(response).size).toBe(0);
  });
});

describe('GET /api/auth/callback', () => {
  it('sets the session and CSRF cookies, clears the sign-in cookie and redirects to the return path', async () => {
    const { callback, sessionKey } = await testApp.signIn();
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/admin/kanban');
    const cookies = setCookies(callback);
    expect(cookies.get('__Host-signin')).toBe('');
    expect(sessionKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookies.get('__Host-csrf')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('on failure clears the sign-in cookie, logs one reason and redirects without detail', async () => {
    const login = await testApp.send('/api/auth/login');
    const cookie = `__Host-signin=${setCookies(login).get('__Host-signin')}`;
    const forgedState = 'f'.repeat(43);
    const response = await testApp.send(`/api/auth/callback?code=code-1&state=${forgedState}`, { headers: { cookie } });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/admin/signed-out?reason=signin_failed');
    expect([...setCookies(response).entries()]).toStrictEqual([['__Host-signin', '']]);
    const failures = testApp.logLines.filter((line) => line.includes('sign_in_failed'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('"reason":"state_mismatch"');
    expect(testApp.sessionStore.sessions.size).toBe(0);
  });

  it.each([
    ['an unknown parameter', (state: string) => `code=code-1&state=${state}&debug=1`],
    ['a repeated code', (state: string) => `code=code-1&code=code-2&state=${state}`],
    ['a state of the wrong length', (state: string) => `code=code-1&state=${state}x`],
    ["Cognito's error answer", (state: string) => `error=access_denied&error_description=cancelled&state=${state}`],
  ])('treats %s as a failed sign-in: cookie cleared, one log line, failure redirect (FR-037)', async (_case, query) => {
    const login = await testApp.send('/api/auth/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const cookie = `__Host-signin=${setCookies(login).get('__Host-signin')}`;
    const response = await testApp.send(`/api/auth/callback?${query(state)}`, { headers: { cookie } });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/admin/signed-out?reason=signin_failed');
    expect([...setCookies(response).entries()]).toStrictEqual([['__Host-signin', '']]);
    const failures = testApp.logLines.filter((line) => line.includes('sign_in_failed'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('"reason":"invalid_query"');
    expect(testApp.sessionStore.sessions.size).toBe(0);
    expect(testApp.identityProvider.exchanged).toHaveLength(0);
  });

  it('puts no token in the redirect, the cookies or the logs', async () => {
    const { callback } = await testApp.signIn();
    const visible = [callback.headers.get('location'), ...callback.headers.getSetCookie(), ...testApp.logLines].join('\n');
    for (const token of ['access-admin', 'id-admin', 'code-1']) expect(visible).not.toContain(token);
  });

  it('stores the CloudFront location on the session and its audit row, never in the logs (FR-056)', async () => {
    await testApp.signIn(undefined, {
      'cloudfront-viewer-address': '203.0.113.7:5000',
      'cloudfront-viewer-country': 'BO',
      'cloudfront-viewer-city': 'Cochabamba',
      'x-forwarded-for': '198.51.100.99',
    });
    const location = { ip: '203.0.113.7', country: 'BO', region: null, city: 'Cochabamba' };
    expect([...testApp.sessionStore.sessions.values()][0]!.location).toStrictEqual(location);
    expect(testApp.sessionStore.audit[0]!.location).toStrictEqual(location);
    expect(testApp.logLines.join('\n')).not.toMatch(/203\.0\.113\.7|198\.51\.100\.99|Cochabamba/);
  });

  it('revokes the session cookie it replaces', async () => {
    const first = await testApp.signIn();
    await testApp.signIn(first.sessionKey);
    const response = await testApp.send('/api/auth/session', { headers: { cookie: `__Host-session=${first.sessionKey}` } });
    expect(response.status).toBe(401);
  });
});

describe('GET /api/auth/session', () => {
  it('returns the email, role and expiry', async () => {
    const { sessionKey } = await testApp.signIn();
    const response = await testApp.send('/api/auth/session', { headers: { cookie: `__Host-session=${sessionKey}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ user: { email: 'admin@example.com' }, role: 'admin', expiresAt: expect.any(String) });
  });
});

describe('POST /api/auth/logout', () => {
  it("revokes the session, clears both cookies and answers with Cognito's logout URL", async () => {
    const { sessionKey, csrfToken } = await testApp.signIn();
    const cookie = `__Host-session=${sessionKey}`;
    const response = await testApp.send('/api/auth/logout', { method: 'POST', headers: { cookie, Origin: SITE_ORIGIN, 'X-CSRF-Token': csrfToken } });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ logoutUrl: testApp.identityProvider.logoutUrl() });
    expect(setCookies(response)).toStrictEqual(new Map([['__Host-session', ''], ['__Host-csrf', '']]));
    expect((await testApp.send('/api/auth/session', { headers: { cookie } })).status).toBe(401);
  });

  it('needs the CSRF token', async () => {
    const { sessionKey } = await testApp.signIn();
    const response = await testApp.send('/api/auth/logout', { method: 'POST', headers: { cookie: `__Host-session=${sessionKey}`, Origin: SITE_ORIGIN } });
    expect(response.status).toBe(403);
    expect(testApp.sessionStore.revokeCalls).toBe(0);
  });
});
