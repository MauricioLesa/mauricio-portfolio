import { describe, expect, it } from 'vitest';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import { newConnection, type Connection } from '../../../src/auth/domain/connection.js';
import type { Permission } from '../../../src/auth/domain/permissions.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';
import { authFixture, MCP_RESOURCE } from '../../fakes/auth-fixture.js';

const SESSION = { id: '6f1c2c1e-8a4b-4c55-9d9e-2f6a1b0c3d4e' as Uuid, userSub: 'admin-sub' };

/** A fixture with one connection holding `granted`, and a token for it carrying `scopes`. */
async function connected(granted: Permission[], scopes: string[] = granted, overrides: Partial<Connection> = {}, audience = MCP_RESOURCE) {
  const fixture = authFixture();
  const connection = { ...newConnection({ id: '0b7d3f5e-1c2a-4e8b-9f6d-3a5c7e9b1d2f' as Uuid, clientId: 'codex', clientName: 'Codex', userSub: 'admin-sub', permissions: granted }, fixture.clock.now()), ...overrides };
  await fixture.connections.create({ connection, grantId: 'grant-1', audit: auditEntry('connection_approved', SESSION, 'ok', fixture.clock.now()) });
  fixture.appTokens.tokens.set('token-1', { grantId: 'grant-1', audience, scopes });
  const check = (requires: Permission = 'kanban:read', token = 'token-1') => fixture.authenticateApp.execute({ token, requires });
  return { ...fixture, check };
}

describe('AuthenticateApp', () => {
  it('accepts a live token whose connection is active and holds the permission', async () => {
    const { check } = await connected(['kanban:read']);
    expect(await check()).toMatchObject({ ok: true, connection: { clientName: 'Codex' } });
  });

  it('refuses an unknown token, another audience, and a token without a connection with 401', async () => {
    expect(await (await connected(['kanban:read'])).check('kanban:read', 'other')).toMatchObject({ status: 'unauthenticated', reason: 'unknown_token' });
    expect(await (await connected(['kanban:read'], ['kanban:read'], {}, 'https://site.example/api/mcp/other')).check()).toMatchObject({ reason: 'wrong_audience' });
    const orphan = await connected(['kanban:read']);
    orphan.connections.connections.clear();
    expect(await orphan.check()).toMatchObject({ status: 'unauthenticated', reason: 'no_connection' });
  });

  it('refuses a revoked or ended connection with 401, whatever the token says', async () => {
    expect(await (await connected(['kanban:read'], ['kanban:read'], { revokedAt: new Date() })).check()).toMatchObject({ reason: 'connection_ended' });
    const idle = await connected(['kanban:read']);
    idle.clock.advanceMinutes(31 * 24 * 60);
    expect(await idle.check()).toMatchObject({ status: 'unauthenticated', reason: 'connection_ended' });
  });

  it('needs the permission in both the token and the connection', async () => {
    expect(await (await connected(['kanban:read'], ['kanban:read', 'kanban:write'])).check('kanban:write')).toMatchObject({ status: 'forbidden' });
    expect(await (await connected(['kanban:read', 'kanban:write'], ['kanban:read'])).check('kanban:write')).toMatchObject({ status: 'forbidden' });
  });

  it('saves last use once the interval has passed, and a conflict there does not fail the request', async () => {
    const fixture = await connected(['kanban:read']);
    await fixture.check();
    expect(fixture.connections.touches).toBe(0);
    fixture.clock.advanceMinutes(5);
    await fixture.check();
    expect(fixture.connections.touches).toBe(1);
    fixture.clock.advanceMinutes(5);
    fixture.connections.conflictOnTouch = true;
    expect(await fixture.check()).toMatchObject({ ok: true });
  });

  it('does not count a request refused for its permission as use', async () => {
    const fixture = await connected(['kanban:read']);
    fixture.clock.advanceMinutes(5);
    expect(await fixture.check('kanban:write')).toMatchObject({ status: 'forbidden' });
    expect(fixture.connections.touches).toBe(0);
  });
});
