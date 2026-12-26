import { Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RequirePermission } from '../../../../src/auth/adapters/inbound/http/permission.decorators.js';
import type { GuardedRequest } from '../../../../src/auth/adapters/inbound/http/session.guard.js';
import { startAppSignIn } from '../../../fakes/app-sign-in.js';
import { SITE_ORIGIN } from '../../../fakes/test-app.js';

/** Stands in for the MCP endpoint, which does not exist yet: one read route, one write route. */
@Controller('mcp/test')
class McpTestController {
  @Get()
  @RequirePermission('kanban:read')
  read(@Req() request: GuardedRequest): { clientName: string | undefined } {
    return { clientName: request.appConnection?.clientName };
  }

  @Post()
  @RequirePermission('kanban:write')
  @HttpCode(200)
  write(): { ok: true } {
    return { ok: true };
  }
}

const METADATA = `resource_metadata="${SITE_ORIGIN}/.well-known/oauth-protected-resource/api/mcp/workspace"`;

let signIn: Awaited<ReturnType<typeof startAppSignIn>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  signIn = await startAppSignIn([McpTestController]);
}, 60_000);

afterAll(() => signIn.app.app.close());

/** Calls the test MCP route with the given headers. */
const call = (method: 'GET' | 'POST', headers: Record<string, string> = {}) => signIn.app.send('/api/mcp/test', { method, headers });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('an app token on /api/mcp/*', () => {
  it('lets a connected app in, with its connection attached to the request', async () => {
    const token = await signIn.connectApp(['kanban:read', 'kanban:write']);
    const response = await call('GET', bearer(token));
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ clientName: 'Codex' });
    expect((await call('POST', bearer(token))).status).toBe(200);
  });

  it('answers 401 with where to sign in when there is no token, or one the server does not know', async () => {
    const missing = await call('GET');
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe(`Bearer ${METADATA}`);
    for (const authorization of ['Bearer unknown-token', 'Bearer two tokens', 'Bearer ']) {
      const response = await call('GET', { authorization });
      expect(response.status, authorization).toBe(401);
      expect(response.headers.get('www-authenticate'), authorization).toContain(METADATA);
    }
  });

  it('answers 403 insufficient_scope when the token lacks the route permission', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    expect((await call('GET', bearer(token))).status).toBe(200);
    const response = await call('POST', bearer(token));
    expect(response.status).toBe(403);
    expect(await response.json()).toStrictEqual({ error: 'insufficient_scope' });
    expect(response.headers.get('www-authenticate')).toBe(`Bearer error="insufficient_scope", scope="kanban:write", ${METADATA}`);
  });

  it('refuses a token whose connection was revoked, even while the grant is still there', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    await signIn.rows('UPDATE connections SET revoked_at = now() WHERE revoked_at IS NULL');
    const response = await call('GET', bearer(token));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", ${METADATA}`);
  });

  it('refuses another site as Origin, a session cookie, and an app token on a browser route', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    expect((await call('GET', { ...bearer(token), origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('GET', { ...bearer(token), origin: SITE_ORIGIN })).status).toBe(200);
    const { sessionKey } = await signIn.app.signIn();
    expect((await call('GET', { cookie: `__Host-session=${sessionKey}` })).status).toBe(400);
    expect((await signIn.app.send('/api/v1/placeholder', { headers: bearer(token) })).status).toBe(400);
  });

  it('saves last use at most every few minutes', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    const lastUsed = async () => (await signIn.rows('SELECT last_used_at FROM connections ORDER BY created_at DESC LIMIT 1'))[0]!.last_used_at as Date;
    const approvedAt = await lastUsed();
    await call('GET', bearer(token));
    expect(await lastUsed()).toStrictEqual(approvedAt);
    await signIn.rows(`UPDATE connections SET last_used_at = now() - interval '10 minutes' WHERE id = (SELECT id FROM connections ORDER BY created_at DESC LIMIT 1)`);
    await call('GET', bearer(token));
    expect((await lastUsed()).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});
