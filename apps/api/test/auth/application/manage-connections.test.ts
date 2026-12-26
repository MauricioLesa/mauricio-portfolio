import { describe, expect, it } from 'vitest';
import { ManageConnections } from '../../../src/auth/application/manage-connections.js';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import { UNKNOWN_LOCATION } from '../../../src/auth/domain/client-location.js';
import { CONNECTION_IDLE_TIMEOUT_MS, newConnection } from '../../../src/auth/domain/connection.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';
import { FakeClock } from '../../fakes/fake-clock.js';
import { InMemoryAppTokens, InMemoryConnectionStore } from '../../fakes/in-memory-connection-store.js';

const SESSION = { id: '6f1c2c1e-8a4b-4c55-9d9e-2f6a1b0c3d4e' as Uuid, userSub: 'admin-sub' };
const ID = '0b7d3f5e-1c2a-4e8b-9f6d-3a5c7e9b1d2f' as Uuid;

/** A ManageConnections over in-memory fakes holding one active connection on grant-1. */
async function setup() {
  const clock = new FakeClock();
  const connections = new InMemoryConnectionStore();
  const tokens = new InMemoryAppTokens();
  const connection = newConnection({ id: ID, clientId: 'codex', clientName: 'Codex', userSub: 'admin-sub', permissions: ['kanban:read'] }, clock.now());
  await connections.create({ connection, grantId: 'grant-1', audit: auditEntry('connection_approved', SESSION, 'ok', clock.now()) });
  const manage = new ManageConnections(connections, tokens, clock);
  const revoke = (id: Uuid = ID) => manage.revoke({ id, session: SESSION, location: UNKNOWN_LOCATION });
  return { clock, connections, tokens, manage, revoke, connection };
}

describe('ManageConnections', () => {
  it('lists a connection with its state and when it ends: the idle end while active, the revocation once revoked', async () => {
    const { manage, revoke, connection, clock } = await setup();
    expect(await manage.list()).toMatchObject([{ id: ID, clientName: 'Codex', state: 'active', endsAt: new Date(connection.lastUsedAt.getTime() + CONNECTION_IDLE_TIMEOUT_MS) }]);
    clock.advanceMinutes(10);
    await revoke();
    expect(await manage.list()).toMatchObject([{ state: 'revoked', endsAt: clock.now() }]);
  });

  it('marks the connection revoked before deleting the grant, so a failed deletion still leaves the app blocked', async () => {
    const { connections, tokens, revoke } = await setup();
    tokens.revokeGrant = async () => {
      throw new Error('oauth_record_store_revoke_failed');
    };
    await expect(revoke()).rejects.toThrow();
    expect((await connections.findByGrantId('grant-1'))?.revokedAt).not.toBeNull();
  });

  it('is harmless to repeat: one audit row, and the grant deletion is tried again', async () => {
    const { connections, tokens, revoke } = await setup();
    expect(await revoke()).toBe('revoked');
    expect(await revoke()).toBe('revoked');
    expect(connections.audit.map((entry) => entry.action)).toStrictEqual(['connection_approved', 'connection_revoked']);
    expect(tokens.revoked).toStrictEqual(['grant-1', 'grant-1']);
  });

  it('answers not_found for an unknown connection and deletes nothing', async () => {
    const { tokens, revoke } = await setup();
    expect(await revoke('11111111-1111-4111-8111-111111111111' as Uuid)).toBe('not_found');
    expect(tokens.revoked).toStrictEqual([]);
  });
});
