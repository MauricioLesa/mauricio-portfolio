import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SITE_ORIGIN, startTestApp } from '../../../fakes/test-app.js';

let testApp: Awaited<ReturnType<typeof startTestApp>>;

beforeAll(async () => {
  testApp = await startTestApp();
});

afterAll(async () => {
  await testApp.app.close();
});

/** Every protected route with the method and headers a legitimate caller would use, minus the credential. */
const BROWSER_ROUTES = [
  { name: 'GET /api/v1/placeholder', method: 'GET', path: '/api/v1/placeholder' },
  { name: 'GET /api/auth/session', method: 'GET', path: '/api/auth/session' },
  { name: 'POST /api/auth/logout', method: 'POST', path: '/api/auth/logout' },
];

/** A session cookie whose session was moved into the given state. */
async function sessionIn(state: 'idle' | 'expired' | 'revoked'): Promise<string> {
  const { sessionKey } = await testApp.signIn();
  const stored = testApp.sessionStore.sessions.get(sessionKey)!;
  const longAgo = new Date(Date.now() - 9 * 60 * 60_000);
  const changes =
    state === 'idle'
      ? { lastSeenAt: new Date(Date.now() - 31 * 60_000) }
      : state === 'expired'
        ? { createdAt: longAgo, expiresAt: new Date(Date.now() - 1) }
        : { revokedAt: new Date() };
  testApp.sessionStore.sessions.set(sessionKey, { ...stored, session: { ...stored.session, ...changes } });
  return sessionKey;
}

describe('access-control matrix', () => {
  it.each(BROWSER_ROUTES)('$name: anonymous → 401', async ({ method, path }) => {
    expect((await testApp.send(path, { method, headers: { Origin: SITE_ORIGIN } })).status).toBe(401);
  });

  it.each(BROWSER_ROUTES)('$name: idle, expired or revoked session → 401', async ({ method, path }) => {
    for (const state of ['idle', 'expired', 'revoked'] as const) {
      const sessionKey = await sessionIn(state);
      const csrfToken = testApp.sessionStore.sessions.get(sessionKey)!.session.csrfToken;
      const headers = { cookie: `__Host-session=${sessionKey}`, Origin: SITE_ORIGIN, 'X-CSRF-Token': csrfToken };
      const response = await testApp.send(path, { method, headers });
      expect(response.status, state).toBe(401);
      expect(await response.json()).toStrictEqual({ error: 'unauthenticated' });
    }
  });

  it.each(BROWSER_ROUTES)('$name: a bearer, or a bearer with the cookie → 400', async ({ method, path }) => {
    const { sessionKey } = await testApp.signIn();
    const variants: Array<Record<string, string>> = [{ Authorization: 'Bearer abc' }, { Authorization: 'Bearer abc', cookie: `__Host-session=${sessionKey}` }];
    for (const headers of variants) {
      expect((await testApp.send(path, { method, headers: { ...headers, Origin: SITE_ORIGIN } })).status).toBe(400);
    }
  });

  it('POST /api/mcp/placeholder: a cookie → 400, no credential → 401, any bearer → 401 until tokens exist', async () => {
    const { sessionKey } = await testApp.signIn();
    const send = (headers: Record<string, string>) => testApp.send('/api/mcp/placeholder', { method: 'POST', headers });
    expect((await send({ cookie: `__Host-session=${sessionKey}` })).status).toBe(400);
    expect((await send({})).status).toBe(401);
    expect((await send({ Authorization: 'Bearer anything' })).status).toBe(401);
  });

  it('refuses a cookie write from another origin or without one, before reading the session', async () => {
    const { sessionKey, csrfToken } = await testApp.signIn();
    const { sessionStore } = testApp;
    let lookups = 0;
    const findByKey = sessionStore.findByKey.bind(sessionStore);
    sessionStore.findByKey = async (key) => {
      lookups += 1;
      return findByKey(key);
    };
    try {
      for (const origin of [undefined, 'https://evil.example']) {
        const headers: Record<string, string> = { cookie: `__Host-session=${sessionKey}`, 'X-CSRF-Token': csrfToken };
        if (origin) headers.Origin = origin;
        expect((await testApp.send('/api/auth/logout', { method: 'POST', headers })).status).toBe(403);
      }
    } finally {
      sessionStore.findByKey = findByKey;
    }
    expect(lookups).toBe(0);
  });

  it('refuses a cookie write without a CSRF token before reading the session', async () => {
    const { sessionKey } = await testApp.signIn();
    const { sessionStore } = testApp;
    let lookups = 0;
    const findByKey = sessionStore.findByKey.bind(sessionStore);
    sessionStore.findByKey = async (key) => {
      lookups += 1;
      return findByKey(key);
    };
    try {
      const headers = { cookie: `__Host-session=${sessionKey}`, Origin: SITE_ORIGIN };
      expect((await testApp.send('/api/auth/logout', { method: 'POST', headers })).status).toBe(403);
    } finally {
      sessionStore.findByKey = findByKey;
    }
    expect(lookups).toBe(0);
  });

  it('refuses a cookie write with a wrong CSRF token before any provider call or session write', async () => {
    const { sessionKey } = await testApp.signIn();
    const { sessionStore, identityProvider } = testApp;
    const stored = sessionStore.sessions.get(sessionKey)!;
    // Due for both a role refresh and a last-seen write, so a late CSRF check would show up here.
    const dueSession = { ...stored.session, roleConfirmedAt: new Date(Date.now() - 16 * 60_000), lastSeenAt: new Date(Date.now() - 2 * 60_000) };
    sessionStore.sessions.set(sessionKey, { ...stored, session: dueSession });
    const refreshesBefore = identityProvider.refreshed.length;
    const touchesBefore = sessionStore.touches;
    const headers = { cookie: `__Host-session=${sessionKey}`, Origin: SITE_ORIGIN, 'X-CSRF-Token': 'wrong' };
    expect((await testApp.send('/api/auth/logout', { method: 'POST', headers })).status).toBe(403);
    expect(identityProvider.refreshed.length).toBe(refreshesBefore);
    expect(identityProvider.revoked).toHaveLength(0);
    expect(sessionStore.touches).toBe(touchesBefore);
    expect(sessionStore.sessions.get(sessionKey)).toStrictEqual({ ...stored, session: dueSession });
  });

  it('makes no session store call for 100 requests without a credential', async () => {
    const { sessionStore } = testApp;
    let calls = 0;
    const findByKey = sessionStore.findByKey.bind(sessionStore);
    sessionStore.findByKey = async (key) => {
      calls += 1;
      return findByKey(key);
    };
    try {
      for (let index = 0; index < 100; index += 1) await testApp.send('/api/v1/placeholder');
    } finally {
      sessionStore.findByKey = findByKey;
    }
    expect(calls).toBe(0);
  });
});
