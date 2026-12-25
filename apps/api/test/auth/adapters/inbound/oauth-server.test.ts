import { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drizzle } from 'drizzle-orm/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import type Provider from 'oidc-provider';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE_CODE_CLIENT_ID, CODEX_CLIENT_ID, createOAuthServer } from '../../../../src/auth/adapters/inbound/http/oauth-server.js';
import { oauthRecordAdapter } from '../../../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { CONNECTION_ABSOLUTE_LIFETIME_MS } from '../../../../src/auth/domain/connection.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';
import { recordingLineWriter } from '../../../fakes/recording-line-writer.js';

const SITE_ORIGIN = 'https://site.example';
const RESOURCE = `${SITE_ORIGIN}/api/mcp/workspace`;
const DAY_SECONDS = 24 * 60 * 60;
const CLAUDE_CODE_DOCUMENT = {
  client_id: CLAUDE_CODE_CLIENT_ID,
  client_name: 'Claude Code',
  redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  application_type: 'native',
  token_endpoint_auth_method: 'none',
};

let provider: Provider;
let server: Server;
let baseUrl: string;
const fetched: string[] = [];
const logLines: string[] = [];

/** Serves Claude Code's document and records every URL the server fetches. */
const fakeFetch = (async (url: string | URL) => {
  fetched.push(String(url));
  return new Response(JSON.stringify(CLAUDE_CODE_DOCUMENT), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  const client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const oauth = createOAuthServer({
    siteOrigin: SITE_ORIGIN,
    settings: { jwks: { keys: [await exportJWK(privateKey)] }, cookieKeys: [randomBytes(32).toString('base64url')] },
    adapter: oauthRecordAdapter(drizzle(client) as unknown as Database, { now: () => new Date() }),
    logger: new JsonLogger('info', recordingLineWriter(logLines)),
    fetch: fakeFetch,
  });
  provider = oauth.provider;
  server = createServer(oauth.handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(() => new Promise((resolve) => server.close(resolve)));

const send = (path: string, init: RequestInit = {}) => fetch(`${baseUrl}${path}`, { redirect: 'manual', ...init });

/** The authorization request of a public client with PKCE, with `changes` applied; an undefined value drops the parameter. */
function authorize(changes: Record<string, string | undefined>) {
  const params: Record<string, string | undefined> = {
    client_id: CODEX_CLIENT_ID,
    redirect_uri: 'http://127.0.0.1:53121/callback',
    response_type: 'code',
    scope: 'kanban:read',
    resource: RESOURCE,
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    state: 'state-5f2c',
    ...changes,
  };
  return send(`/auth?${new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined))}`);
}

/** The OAuth error of a response, from its redirect's query or fragment, or from its JSON body. */
async function oauthError(response: Response): Promise<string | undefined> {
  const location = response.headers.get('location');
  if (location) {
    const url = new URL(location);
    return url.searchParams.get('error') ?? new URLSearchParams(url.hash.slice(1)).get('error') ?? undefined;
  }
  return ((await response.json()) as { error?: string }).error;
}

/** A refresh token for Codex, issued `daysAgo` days ago, stored as the server would store it. */
async function refreshTokenIssued(daysAgo: number): Promise<string> {
  const client = await provider.Client.find(CODEX_CLIENT_ID);
  const grant = new provider.Grant({ accountId: 'admin-sub', clientId: CODEX_CLIENT_ID });
  grant.addResourceScope(RESOURCE, 'kanban:read');
  const grantId = await grant.save();
  const iiat = Math.floor(Date.now() / 1000) - daysAgo * DAY_SECONDS;
  return new provider.RefreshToken({ client: client!, accountId: 'admin-sub', grantId, scope: 'kanban:read', resource: RESOURCE, gty: 'authorization_code', iiat }).save();
}

/** Spends a refresh token at the token endpoint. */
const refresh = (refreshToken: string) =>
  send('/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CODEX_CLIENT_ID }),
  });

describe('OAuth server', () => {
  it('offers only the authorization code with S256 PKCE, refresh and revocation', async () => {
    const metadata = (await (await send('/.well-known/openid-configuration')).json()) as Record<string, unknown>;
    expect(metadata.grant_types_supported).toStrictEqual(['authorization_code', 'refresh_token']);
    expect(metadata.response_types_supported).toStrictEqual(['code']);
    expect(metadata.code_challenge_methods_supported).toStrictEqual(['S256']);
    expect(metadata).toHaveProperty('revocation_endpoint');
    // Tokens are plain bearers: no proof-of-possession binding is offered, since the API would not check it.
    expect(metadata).not.toHaveProperty('dpop_signing_alg_values_supported');
    for (const endpoint of ['userinfo_endpoint', 'introspection_endpoint', 'registration_endpoint', 'device_authorization_endpoint']) {
      expect(metadata).not.toHaveProperty(endpoint);
    }
  });

  it.each([
    ['Codex', CODEX_CLIENT_ID, 'http://127.0.0.1:53121/callback'],
    ['Claude Code', CLAUDE_CODE_CLIENT_ID, 'http://localhost:40411/callback'],
  ])('sends %s to the approval page, from any loopback port', async (_name, clientId, redirectUri) => {
    const response = await authorize({ client_id: clientId, redirect_uri: redirectUri });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(new RegExp(`^${SITE_ORIGIN}/admin/connect/[\\w-]+$`));
  });

  it('refuses any other client ID before fetching a document', async () => {
    const before = fetched.length;
    const response = await authorize({ client_id: 'https://attacker.example/oauth/client-metadata', redirect_uri: 'http://127.0.0.1/callback' });
    expect(await oauthError(response)).toBe('invalid_client');
    expect(fetched.slice(before)).toStrictEqual([]);
    expect(fetched.every((url) => url === CLAUDE_CODE_CLIENT_ID)).toBe(true);
  });

  it.each([
    ['without a resource', { resource: undefined }, 'invalid_target'],
    ['for another resource', { resource: `${SITE_ORIGIN}/api/mcp/other` }, 'invalid_target'],
    ['without PKCE', { code_challenge: undefined, code_challenge_method: undefined }, 'invalid_request'],
    ['with plain PKCE', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['for an implicit grant', { response_type: 'token' }, 'unsupported_response_type'],
  ])('refuses an authorization request %s', async (_case, changes, error) => {
    expect(await oauthError(await authorize(changes))).toBe(error);
  });

  it('rotates the refresh token, and revokes the grant when an old one is used again', async () => {
    const first = await refreshTokenIssued(0);
    const response = await refresh(first);
    const tokens = (await response.json()) as { refresh_token: string; expires_in: number; scope: string };
    expect(response.status).toBe(200);
    expect(tokens.refresh_token).not.toBe(first);
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.scope).toBe('kanban:read');

    expect(await oauthError(await refresh(first))).toBe('invalid_grant');
    expect(await oauthError(await refresh(tokens.refresh_token))).toBe('invalid_grant');
    expect(logLines.join('\n')).not.toMatch(new RegExp(`${first}|${tokens.refresh_token}|"stack"`));
  });

  it('never lets a rotated refresh token outlive the absolute lifetime', async () => {
    const { refresh_token: rotated } = (await (await refresh(await refreshTokenIssued(80))).json()) as { refresh_token: string };
    const stored = await provider.RefreshToken.find(rotated);
    // The lifetime is worked out in whole seconds, so the clock can tick once between the two readings.
    expect(Math.abs(stored!.exp! - stored!.iiat! - CONNECTION_ABSOLUTE_LIFETIME_MS / 1000)).toBeLessThanOrEqual(1);
  });
});
