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
    expect(testApp.secretBox.calls).toHaveLength(0);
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
    const response = await testApp.send('/api/auth/callback?code=code-1&state=forged', { headers: { cookie } });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/admin/signed-out?reason=signin_failed');
    expect([...setCookies(response).entries()]).toStrictEqual([['__Host-signin', '']]);
    const failures = testApp.logLines.filter((line) => line.includes('sign_in_failed'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('"reason":"state_mismatch"');
    expect(testApp.sessionStore.sessions.size).toBe(0);
  });

  it('puts no token in the redirect, the cookies or the logs', async () => {
    const { callback } = await testApp.signIn();
    const visible = [callback.headers.get('location'), ...callback.headers.getSetCookie(), ...testApp.logLines].join('\n');
    for (const token of ['access-admin', 'id-admin', 'refresh-1', 'code-1']) expect(visible).not.toContain(token);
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
  it('revokes the session, revokes the refresh token once, clears both cookies and answers 204', async () => {
    const { sessionKey, csrfToken } = await testApp.signIn();
    const cookie = `__Host-session=${sessionKey}`;
    const response = await testApp.send('/api/auth/logout', { method: 'POST', headers: { cookie, Origin: SITE_ORIGIN, 'X-CSRF-Token': csrfToken } });
    expect(response.status).toBe(204);
    expect(setCookies(response)).toStrictEqual(new Map([['__Host-session', ''], ['__Host-csrf', '']]));
    expect(testApp.identityProvider.revoked).toStrictEqual(['refresh-1']);
    expect((await testApp.send('/api/auth/session', { headers: { cookie } })).status).toBe(401);
  });

  it('needs the CSRF token', async () => {
    const { sessionKey } = await testApp.signIn();
    const response = await testApp.send('/api/auth/logout', { method: 'POST', headers: { cookie: `__Host-session=${sessionKey}`, Origin: SITE_ORIGIN } });
    expect(response.status).toBe(403);
    expect(testApp.identityProvider.revoked).toHaveLength(0);
  });
});
