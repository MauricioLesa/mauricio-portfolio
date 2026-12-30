import { PGlite } from '@electric-sql/pglite';
import type { Type } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { expect } from 'vitest';
import { CLAUDE_CLIENT_ID, CLAUDE_REDIRECT_URI, CODEX_CLIENT_ID } from '../../src/auth/adapters/inbound/http/oauth-server.js';
import { DrizzleConnectionStore } from '../../src/auth/adapters/outbound/db/drizzle-connection-store.js';
import { oauthRecordAdapter } from '../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { applyMigrations } from '../../src/platform/db/migrate.js';
import { SITE_ORIGIN, startTestApp, TEST_CONFIG } from './test-app.js';

export const RESOURCE = `${SITE_ORIGIN}/api/mcp/workspace`;
export const REDIRECT_URI = 'http://127.0.0.1:53121/callback';

/** A pre-registered client and the redirect it signs in with. */
export interface TestClient {
  readonly clientId: string;
  readonly redirectUri: string;
}
export const CODEX: TestClient = { clientId: CODEX_CLIENT_ID, redirectUri: REDIRECT_URI };
export const CLAUDE: TestClient = { clientId: CLAUDE_CLIENT_ID, redirectUri: CLAUDE_REDIRECT_URI };
// The PKCE example pair from RFC 7636, appendix B.
const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/** The real app with the OAuth server on, over a migrated PGlite, and the steps of an app's sign-in as a browser and Codex take them. */
export async function startAppSignIn(controllers: Type[] = []) {
  const client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  const db = drizzle(client) as unknown as Database;
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const oauthServer = { jwks: { keys: [await exportJWK(privateKey)] }, cookieKeys: [randomBytes(32).toString('base64url')] };
  const app = await startTestApp({ ...TEST_CONFIG, oauthServer }, oauthRecordAdapter(db, { now: () => new Date() }), new DrizzleConnectionStore(db), controllers);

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

  /** Where the browser is sent when an app starts its sign-in. */
  async function signInLocation(browser: Browser, scope = 'kanban:read kanban:write', client = CODEX): Promise<string | null> {
    const params = { client_id: client.clientId, redirect_uri: client.redirectUri, response_type: 'code', scope, resource: RESOURCE, code_challenge: CODE_CHALLENGE, code_challenge_method: 'S256', state: 'state-4d2a' };
    const response = await browser.send(`/api/auth/oauth/auth?${new URLSearchParams(params)}`);
    return response.headers.get('location');
  }

  /** Starts an app's sign-in, Codex's by default; returns the interaction's id from the approval page's address. */
  async function startSignIn(browser: Browser, scope = 'kanban:read kanban:write', client = CODEX): Promise<string> {
    return new URL((await signInLocation(browser, scope, client))!).pathname.split('/').pop()!;
  }

  /** Answers the request, follows the browser back to the OAuth server, and returns where the app is sent. */
  async function answer(browser: Browser, id: string, action: 'approve' | 'refuse', permissions?: string[]): Promise<URL> {
    const response = await browser.send(`/api/auth/connect/${id}/${action}`, { method: 'POST', body: action === 'approve' ? { permissions } : undefined });
    expect(response.status).toBe(200);
    const { redirectTo } = (await response.json()) as { redirectTo: string };
    return new URL((await browser.send(new URL(redirectTo).pathname)).headers.get('location')!);
  }

  /** Exchanges the code as the app would, Codex by default; returns the token endpoint's answer. */
  async function exchange(landed: URL, client = CODEX): Promise<{ access_token?: string; scope?: string }> {
    const body = new URLSearchParams({ grant_type: 'authorization_code', code: landed.searchParams.get('code')!, code_verifier: CODE_VERIFIER, client_id: client.clientId, redirect_uri: client.redirectUri });
    const response = await app.send('/api/auth/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    return (await response.json()) as { access_token?: string; scope?: string };
  }

  /** A full approval: the admin grants `permissions` and Codex gets its access token. */
  async function connectApp(permissions: string[]): Promise<string> {
    const browser = await adminBrowser();
    const { access_token: token } = await exchange(await answer(browser, await startSignIn(browser), 'approve', permissions));
    return token!;
  }

  return { app, client, rows, adminBrowser, signInLocation, startSignIn, answer, exchange, connectApp };
}
