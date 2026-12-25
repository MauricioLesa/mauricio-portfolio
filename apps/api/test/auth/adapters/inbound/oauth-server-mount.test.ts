import { PGlite } from '@electric-sql/pglite';
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/pglite';
import { exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { oauthRecordAdapter } from '../../../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import { SITE_ORIGIN, startTestApp, TEST_CONFIG } from '../../../fakes/test-app.js';

const ORIGIN_SECRET = randomBytes(32).toString('base64url');
const ISSUER = `${SITE_ORIGIN}/api/auth/oauth`;
const DISCOVERY = '/api/auth/oauth/.well-known/openid-configuration';

let app: Awaited<ReturnType<typeof startTestApp>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  const client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const oauthServer = { jwks: { keys: [await exportJWK(privateKey)] }, cookieKeys: [randomBytes(32).toString('base64url')] };
  const records = oauthRecordAdapter(drizzle(client) as unknown as Database, { now: () => new Date() });
  app = await startTestApp({ ...TEST_CONFIG, originSecrets: [ORIGIN_SECRET], oauthServer }, records);
}, 60_000);

afterAll(() => app.app.close());

/** Sends a request with the origin secret, as CloudFront would. */
const send = (path: string, init: RequestInit = {}) => app.send(path, { ...init, headers: { 'x-origin-secret': ORIGIN_SECRET, ...init.headers } });

describe('the mounted OAuth server', () => {
  it('is not mounted without its settings', async () => {
    const plain = await startTestApp();
    expect((await plain.send(DISCOVERY)).status).toBe(404);
    await plain.app.close();
  });

  it('is never reached by a request without the origin secret', async () => {
    const response = await app.send(DISCOVERY);
    expect(response.status).toBe(403);
    expect(await response.json()).toStrictEqual({ error: 'forbidden' });
  });

  it('builds its URLs from SITE_ORIGIN, whatever Host and X-Forwarded-* say', async () => {
    const response = await send(DISCOVERY, { headers: { host: 'attacker.example', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http' } });
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.issuer).toBe(ISSUER);
    expect(metadata.authorization_endpoint).toBe(`${ISSUER}/auth`);
    expect(metadata.token_endpoint).toBe(`${ISSUER}/token`);
  });

  it('reads form bodies itself, ahead of the JSON body parser', async () => {
    const response = await send('/api/auth/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'unknown-token-3e9a', client_id: 'codex' }),
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('logs each request without its query string or token', async () => {
    await send('/api/auth/oauth/auth?client_id=codex&response_type=code&state=state-7c1d&code_challenge=challenge-7c1d');
    const logs = app.logLines.join('\n');
    expect(logs).toContain('"path":"/api/auth/oauth/auth"');
    expect(logs).not.toMatch(/7c1d|3e9a|"stack"/);
  });
});

describe('the site-root metadata addresses', () => {
  const RESOURCE_METADATA = '/.well-known/oauth-protected-resource/api/mcp/workspace';
  const SERVER_METADATA = ['/.well-known/oauth-authorization-server/api/auth/oauth', '/.well-known/openid-configuration/api/auth/oauth'];
  const SPOOFED = { host: 'attacker.example', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http' };

  it('answer 404 while the OAuth server is off', async () => {
    const plain = await startTestApp();
    for (const path of [RESOURCE_METADATA, ...SERVER_METADATA]) expect((await plain.send(path)).status, path).toBe(404);
    await plain.app.close();
  });

  it("describe the MCP endpoint's resource from SITE_ORIGIN", async () => {
    const response = await send(RESOURCE_METADATA, { headers: SPOOFED });
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toStrictEqual({
      resource: `${SITE_ORIGIN}/api/mcp/workspace`,
      authorization_servers: [ISSUER],
      scopes_supported: ['kanban:read', 'kanban:write'],
      bearer_methods_supported: ['header'],
    });
  });

  it.each(SERVER_METADATA)("answer %s with the server's own metadata", async (path) => {
    const own = await (await send(DISCOVERY)).json();
    const metadata = (await (await send(path, { headers: SPOOFED })).json()) as Record<string, unknown>;
    expect(metadata).toStrictEqual(own);
    expect(metadata.token_endpoint).toBe(`${ISSUER}/token`);
  });

  it.each([
    ['GET', '/.well-known/oauth-protected-resource'],
    ['GET', `${RESOURCE_METADATA}/other`],
    ['GET', '/.well-known/oauth-authorization-server'],
    ['GET', '/.well-known/openid-configuration'],
    ['POST', RESOURCE_METADATA],
  ])('leave %s %s alone', async (method, path) => {
    expect((await send(path, { method })).status).toBe(404);
  });

  it('are never reached without the origin secret', async () => {
    expect((await app.send(RESOURCE_METADATA)).status).toBe(403);
  });
});
