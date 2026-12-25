import { Controller, Get } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RequirePermission } from '../../../../src/auth/adapters/inbound/http/permission.decorators.js';
import { hashKey } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { startAppSignIn } from '../../../fakes/app-sign-in.js';
import { SITE_ORIGIN } from '../../../fakes/test-app.js';

/** Stands in for the MCP endpoint, which does not exist yet. */
@Controller('mcp/test')
class McpTestController {
  @Get()
  @RequirePermission('kanban:read')
  read(): { ok: true } {
    return { ok: true };
  }
}

let signIn: Awaited<ReturnType<typeof startAppSignIn>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  signIn = await startAppSignIn([McpTestController]);
}, 60_000);

afterAll(() => signIn.app.app.close());

/** The newest connection's id. */
const newestId = async () => (await signIn.rows('SELECT id FROM connections ORDER BY created_at DESC LIMIT 1'))[0]!.id as string;

describe('the admin managing connected apps', () => {
  it('lists each app with its permissions and state, and nothing about where it connected from', async () => {
    await signIn.connectApp(['kanban:read', 'kanban:write']);
    const browser = await signIn.adminBrowser();
    const response = await browser.send('/api/v1/connections');
    expect(response.status).toBe(200);
    const { connections } = (await response.json()) as { connections: Array<Record<string, unknown>> };
    expect(connections[0]).toStrictEqual({
      id: await newestId(),
      clientName: 'Codex',
      permissions: ['kanban:read', 'kanban:write'],
      createdAt: expect.any(String),
      lastUsedAt: expect.any(String),
      endsAt: expect.any(String),
      state: 'active',
    });
  });

  it('revokes an app: its token stops working, its grant and tokens are deleted, and an audit row is written', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    const id = await newestId();
    const [{ grant_id: grantId }] = (await signIn.rows(`SELECT grant_id FROM connections WHERE id = '${id}'`)) as [{ grant_id: string }];
    const ofGrant = `SELECT kind FROM oauth_records WHERE (grant_id = '${grantId}' AND kind <> 'Interaction') OR (kind = 'Grant' AND id_hash = '${hashKey(grantId)}')`;
    expect((await signIn.rows(ofGrant)).map((row) => row.kind).sort()).toStrictEqual(['AccessToken', 'AuthorizationCode', 'Grant', 'RefreshToken']);
    const browser = await signIn.adminBrowser();
    expect((await browser.send(`/api/v1/connections/${id}/revoke`, { method: 'POST' })).status).toBe(204);
    expect((await signIn.app.send('/api/mcp/test', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    expect(await signIn.rows(ofGrant)).toStrictEqual([]);
    expect(await signIn.rows("SELECT action FROM audit_entries WHERE action = 'connection_revoked'")).toHaveLength(1);
    expect((await browser.send(`/api/v1/connections/${id}/revoke`, { method: 'POST' })).status).toBe(204);
    expect(await signIn.rows("SELECT action FROM audit_entries WHERE action = 'connection_revoked'")).toHaveLength(1);
  });

  it('answers 404 for an unknown or malformed id', async () => {
    const browser = await signIn.adminBrowser();
    for (const id of ['11111111-1111-4111-8111-111111111111', 'not-a-uuid']) {
      expect((await browser.send(`/api/v1/connections/${id}/revoke`, { method: 'POST' })).status, id).toBe(404);
    }
  });

  it('needs a session, the CSRF token on revoke, and refuses an app token', async () => {
    const token = await signIn.connectApp(['kanban:read']);
    const id = await newestId();
    expect((await signIn.app.send('/api/v1/connections')).status).toBe(401);
    expect((await signIn.app.send('/api/v1/connections', { headers: { authorization: `Bearer ${token}` } })).status).toBe(400);
    const { sessionKey } = await signIn.app.signIn();
    const revoke = await signIn.app.send(`/api/v1/connections/${id}/revoke`, { method: 'POST', headers: { cookie: `__Host-session=${sessionKey}`, origin: SITE_ORIGIN } });
    expect(revoke.status).toBe(403);
    expect(await signIn.rows(`SELECT revoked_at FROM connections WHERE id = '${id}'`)).toStrictEqual([{ revoked_at: null }]);
  });
});
