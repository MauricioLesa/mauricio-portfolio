import { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drizzle } from 'drizzle-orm/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CODEX_CLIENT_ID, createOAuthServer, OAUTH_SERVER_PATH } from '../../../../src/auth/adapters/inbound/http/oauth-server.js';
import { oauthRecordAdapter } from '../../../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { OidcApprovalRequests } from '../../../../src/auth/adapters/outbound/oidc-approval-requests.js';
import type { Permission } from '../../../../src/auth/domain/permissions.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';

const SITE_ORIGIN = 'https://site.example';
const RESOURCE = `${SITE_ORIGIN}/api/mcp/workspace`;
const REDIRECT_URI = 'http://127.0.0.1:53121/callback';
// The PKCE example pair from RFC 7636, appendix B.
const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CONNECT = /^\/api\/auth\/connect\/([^/]+)(?:\/(approve|refuse))?$/;

let server: Server;
let baseUrl: string;
let approvals: OidcApprovalRequests;
/** What the approval route grants, as the admin chose it. */
let chosen: Permission[];

/** Answers the approval routes the way the API will, straight from the adapter. */
async function connectRoute(request: IncomingMessage, response: ServerResponse, id: string, action?: string): Promise<void> {
  const exchange = { request, response };
  const found = await approvals.find(id, exchange);
  if (!found) return void response.writeHead(404).end();
  let body: unknown = found;
  if (action === 'approve') body = { redirectTo: await approvals.approve(exchange, 'admin-sub', await approvals.grant(found, 'admin-sub', chosen)) };
  if (action === 'refuse') body = { redirectTo: await approvals.refuse(exchange) };
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  const client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const oauth = createOAuthServer({
    siteOrigin: SITE_ORIGIN,
    settings: { jwks: { keys: [await exportJWK(privateKey)] }, cookieKeys: [randomBytes(32).toString('base64url')] },
    adapter: oauthRecordAdapter(drizzle(client) as unknown as Database, { now: () => new Date() }),
    logger: new JsonLogger('error', () => undefined),
  });
  approvals = new OidcApprovalRequests(oauth.provider, RESOURCE);
  server = createServer((request, response) => {
    const url = request.url!;
    const connect = CONNECT.exec(url.split('?')[0]!);
    if (connect) return void connectRoute(request, response, connect[1]!, connect[2]);
    // Mounted as Express mounts it, so the library finds its path in originalUrl.
    Object.assign(request, { originalUrl: url, url: url.slice(OAUTH_SERVER_PATH.length) });
    oauth.handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  chosen = ['kanban:read', 'kanban:write'];
});

/** A browser's cookie jar: each cookie is sent only to paths under its own, as a browser does. */
function browser() {
  const cookies = new Map<string, { value: string; path: string }>();
  return {
    cookies,
    async send(path: string, init: RequestInit = {}): Promise<Response> {
      const cookie = [...cookies].filter(([, c]) => path.startsWith(c.path)).map(([name, c]) => `${name}=${c.value}`).join('; ');
      const response = await fetch(`${baseUrl}${path}`, { redirect: 'manual', ...init, headers: { cookie } });
      for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(';').map((part) => part.trim());
        const [name, value] = pair!.split('=') as [string, string];
        const path = attributes.find((attribute) => attribute.toLowerCase().startsWith('path='))?.slice(5) ?? '/';
        cookies.set(name, { value, path });
      }
      return response;
    },
  };
}

/** Starts Codex's sign-in in the browser; returns the interaction's id from the approval page's address. */
async function startSignIn(user: ReturnType<typeof browser>, scope: string): Promise<string> {
  const params = { client_id: CODEX_CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope, resource: RESOURCE, code_challenge: CODE_CHALLENGE, code_challenge_method: 'S256', state: 'state-9b1e' };
  const response = await user.send(`${OAUTH_SERVER_PATH}/auth?${new URLSearchParams(params)}`);
  const page = new URL(response.headers.get('location')!);
  expect(page.pathname).toMatch(/^\/admin\/connect\/[\w-]+$/);
  return page.pathname.split('/').pop()!;
}

/** Approves or refuses, follows the browser back to the OAuth server, and returns where it lands. */
async function answer(user: ReturnType<typeof browser>, id: string, action: 'approve' | 'refuse'): Promise<URL> {
  const { redirectTo } = (await (await user.send(`/api/auth/connect/${id}/${action}`, { method: 'POST' })).json()) as { redirectTo: string };
  const resumed = await user.send(new URL(redirectTo).pathname);
  return new URL(resumed.headers.get('location')!);
}

/** Exchanges an authorization code for tokens, as Codex would. */
async function exchange(code: string): Promise<{ scope?: string }> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: CODE_VERIFIER, client_id: CODEX_CLIENT_ID, redirect_uri: REDIRECT_URI });
  const response = await fetch(`${baseUrl}${OAUTH_SERVER_PATH}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  return (await response.json()) as { scope?: string };
}

describe('OidcApprovalRequests', () => {
  it('scopes the interaction cookie to the approval routes, and leaves the resume cookie on its own path', async () => {
    const user = browser();
    const id = await startSignIn(user, 'kanban:read');
    expect(user.cookies.get('_interaction')?.path).toBe('/api/auth/connect');
    expect(user.cookies.get('_interaction_resume')?.path).toBe(`${OAUTH_SERVER_PATH}/auth/${id}`);
  });

  it('finds the request only from the browser that started it, and only under its own id', async () => {
    const user = browser();
    const id = await startSignIn(user, 'kanban:read kanban:write');
    expect(await (await user.send(`/api/auth/connect/${id}`)).json()).toStrictEqual({
      id,
      clientId: CODEX_CLIENT_ID,
      clientName: 'Codex',
      redirectUri: REDIRECT_URI,
      requestedScopes: ['kanban:read', 'kanban:write'],
      answered: false,
    });
    expect((await browser().send(`/api/auth/connect/${id}`)).status).toBe(404);
    expect((await user.send('/api/auth/connect/another-id')).status).toBe(404);
    user.cookies.get('_interaction')!.value = 'tampered';
    expect((await user.send(`/api/auth/connect/${id}`)).status).toBe(404);
  });

  it('lets an approved app exchange its code for the permissions granted', async () => {
    const user = browser();
    const id = await startSignIn(user, 'kanban:read kanban:write');
    const landed = await answer(user, id, 'approve');
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect((await exchange(landed.searchParams.get('code')!)).scope).toBe('kanban:read kanban:write');
  });

  it('marks a request as answered once approved', async () => {
    const user = browser();
    const id = await startSignIn(user, 'kanban:read');
    await user.send(`/api/auth/connect/${id}/approve`, { method: 'POST' });
    expect(((await (await user.send(`/api/auth/connect/${id}`)).json()) as { answered: boolean }).answered).toBe(true);
  });

  it('gives only read when write was left out, without asking again', async () => {
    chosen = ['kanban:read'];
    const user = browser();
    const landed = await answer(user, await startSignIn(user, 'kanban:read kanban:write'), 'approve');
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect((await exchange(landed.searchParams.get('code')!)).scope).toBe('kanban:read');
  });

  it('ends a request that also asks for offline_access with only the Kanban permissions', async () => {
    chosen = ['kanban:read'];
    const user = browser();
    const landed = await answer(user, await startSignIn(user, 'offline_access kanban:read'), 'approve');
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect((await exchange(landed.searchParams.get('code')!)).scope).toBe('kanban:read');
  });

  it('ends a request that also asks for openid with access_denied, since openid is never granted', async () => {
    const user = browser();
    const landed = await answer(user, await startSignIn(user, 'openid kanban:read'), 'approve');
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect(landed.searchParams.get('error')).toBe('access_denied');
  });

  it('sends a refused app back with access_denied', async () => {
    const user = browser();
    const landed = await answer(user, await startSignIn(user, 'kanban:read'), 'refuse');
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect(landed.searchParams.get('error')).toBe('access_denied');
    expect(landed.searchParams.has('code')).toBe(false);
  });
});
