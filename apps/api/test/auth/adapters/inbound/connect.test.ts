import { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODEX_CLIENT_ID } from '../../../../src/auth/adapters/inbound/http/oauth-server.js';
import { DrizzleConnectionStore } from '../../../../src/auth/adapters/outbound/db/drizzle-connection-store.js';
import { oauthRecordAdapter } from '../../../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import { SITE_ORIGIN, startTestApp, TEST_CONFIG } from '../../../fakes/test-app.js';

const RESOURCE = `${SITE_ORIGIN}/api/mcp/workspace`;
const REDIRECT_URI = 'http://127.0.0.1:53121/callback';
// The PKCE example pair from RFC 7636, appendix B.
const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

let client: PGlite;
let app: Awaited<ReturnType<typeof startTestApp>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  const db = drizzle(client) as unknown as Database;
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const oauthServer = { jwks: { keys: [await exportJWK(privateKey)] }, cookieKeys: [randomBytes(32).toString('base64url')] };
  app = await startTestApp({ ...TEST_CONFIG, oauthServer }, oauthRecordAdapter(db, { now: () => new Date() }), new DrizzleConnectionStore(db));
}, 60_000);

afterAll(() => app.app.close());

const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;

/** A browser with the admin signed in: each cookie goes only to paths under its own, and writes carry Origin and the CSRF token. */
async function adminBrowser() {
  const { sessionKey, csrfToken } = await app.signIn();
  const cookies = new Map<string, { value: string; path: string }>([
    ['__Host-session', { value: sessionKey, path: '/' }],
    ['__Host-csrf', { value: csrfToken, path: '/' }],
  ]);
  return {
    cookies,
    async send(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
      const cookie = [...cookies].filter(([, c]) => path.startsWith(c.path)).map(([name, c]) => `${name}=${c.value}`).join('; ');
      const write: Record<string, string> = init.method === 'POST' ? { origin: SITE_ORIGIN, 'x-csrf-token': csrfToken, 'content-type': 'application/json' } : {};
      const response = await app.send(path, { method: init.method, headers: { cookie, ...write }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
      for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(';').map((part) => part.trim());
        const [name, value] = pair!.split('=') as [string, string];
        cookies.set(name, { value, path: attributes.find((a) => a.toLowerCase().startsWith('path='))?.slice(5) ?? '/' });
      }
      return response;
    },
  };
}
type Browser = Awaited<ReturnType<typeof adminBrowser>>;

/** Starts Codex's sign-in in the browser; returns the interaction's id from the approval page's address. */
async function startSignIn(browser: Browser, scope = 'kanban:read kanban:write'): Promise<string> {
  const params = { client_id: CODEX_CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope, resource: RESOURCE, code_challenge: CODE_CHALLENGE, code_challenge_method: 'S256', state: 'state-4d2a' };
  const response = await browser.send(`/api/auth/oauth/auth?${new URLSearchParams(params)}`);
  return new URL(response.headers.get('location')!).pathname.split('/').pop()!;
}

/** Answers the request, follows the browser back to the OAuth server, and returns where the app is sent. */
async function answer(browser: Browser, id: string, action: 'approve' | 'refuse', permissions?: string[]): Promise<URL> {
  const response = await browser.send(`/api/auth/connect/${id}/${action}`, { method: 'POST', body: action === 'approve' ? { permissions } : undefined });
  expect(response.status).toBe(200);
  const { redirectTo } = (await response.json()) as { redirectTo: string };
  return new URL((await browser.send(new URL(redirectTo).pathname)).headers.get('location')!);
}

/** Exchanges the code as Codex would; returns the token's permissions. */
async function grantedScope(landed: URL): Promise<string | undefined> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code: landed.searchParams.get('code')!, code_verifier: CODE_VERIFIER, client_id: CODEX_CLIENT_ID, redirect_uri: REDIRECT_URI });
  const response = await app.send('/api/auth/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  return ((await response.json()) as { scope?: string }).scope;
}

describe('approving an app', () => {
  it('shows the request to the browser that started it', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect(await (await browser.send(`/api/auth/connect/${id}`)).json()).toStrictEqual({
      clientName: 'Codex',
      redirectHost: '127.0.0.1:53121',
      loopback: true,
      permissions: ['kanban:read', 'kanban:write'],
    });
  });

  it('is refused to an admin session without the interaction cookie', async () => {
    const id = await startSignIn(await adminBrowser());
    const other = await adminBrowser();
    expect((await other.send(`/api/auth/connect/${id}`)).status).toBe(404);
    expect((await other.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body: { permissions: ['kanban:read'] } })).status).toBe(404);
    expect((await other.send(`/api/auth/connect/${id}/refuse`, { method: 'POST' })).status).toBe(404);
  });

  it('needs a session, and the CSRF token on writes', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect((await app.send(`/api/auth/connect/${id}`)).status).toBe(401);
    const cookie = [...browser.cookies].map(([name, c]) => `${name}=${c.value}`).join('; ');
    expect((await app.send(`/api/auth/connect/${id}/refuse`, { method: 'POST', headers: { cookie, origin: SITE_ORIGIN } })).status).toBe(403);
  });

  it('gives the app a token with the permissions granted, and stores the connection with its audit row', async () => {
    const browser = await adminBrowser();
    const landed = await answer(browser, await startSignIn(browser), 'approve', ['kanban:read', 'kanban:write']);
    expect(await grantedScope(landed)).toBe('kanban:read kanban:write');
    const [connection] = await rows("SELECT * FROM connections WHERE permissions = 'kanban:read kanban:write'");
    expect(connection).toMatchObject({ client_id: CODEX_CLIENT_ID, client_name: 'Codex', revoked_at: null });
    expect(await rows("SELECT action FROM audit_entries WHERE action = 'connection_approved'")).not.toHaveLength(0);
  });

  it('gives only read when the admin leaves write out', async () => {
    const browser = await adminBrowser();
    expect(await grantedScope(await answer(browser, await startSignIn(browser), 'approve', ['kanban:read']))).toBe('kanban:read');
  });

  it('sends a refused app back with access_denied and stores only the audit row', async () => {
    const before = (await rows('SELECT id FROM connections')).length;
    const browser = await adminBrowser();
    const landed = await answer(browser, await startSignIn(browser), 'refuse');
    expect(landed.searchParams.get('error')).toBe('access_denied');
    expect(await rows('SELECT id FROM connections')).toHaveLength(before);
    expect(await rows("SELECT action FROM audit_entries WHERE action = 'connection_refused'")).not.toHaveLength(0);
  });

  it('answers 409 to a second answer, and refuses to approve when nothing grantable was asked for', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    expect((await browser.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body: { permissions: [] } })).status).toBe(200);
    expect((await browser.send(`/api/auth/connect/${id}/refuse`, { method: 'POST' })).status).toBe(409);
    const nothing = await startSignIn(browser, 'offline_access');
    expect((await browser.send(`/api/auth/connect/${nothing}/approve`, { method: 'POST', body: { permissions: ['kanban:read'] } })).status).toBe(422);
  });

  it('refuses a body with anything but known permissions', async () => {
    const browser = await adminBrowser();
    const id = await startSignIn(browser);
    for (const body of [{ permissions: ['kanban:delete'] }, { permissions: [], extra: true }, {}]) {
      expect((await browser.send(`/api/auth/connect/${id}/approve`, { method: 'POST', body })).status).toBe(400);
    }
  });

  it('answers 404 while the OAuth server is off', async () => {
    const plain = await startTestApp();
    const { sessionKey } = await plain.signIn();
    expect((await plain.send('/api/auth/connect/any-id', { headers: { cookie: `__Host-session=${sessionKey}` } })).status).toBe(404);
    await plain.app.close();
  });
});
