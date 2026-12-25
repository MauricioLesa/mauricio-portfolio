import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { DrizzleConnectionStore } from '../../../../src/auth/adapters/outbound/db/drizzle-connection-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { auditEntry } from '../../../../src/auth/domain/audit-entry.js';
import { connectionHistoryCutoff, newConnection } from '../../../../src/auth/domain/connection.js';
import type { Uuid } from '../../../../src/shared/domain/ids.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const SESSION = { id: '6f1c2c1e-8a4b-4c55-9d9e-2f6a1b0c3d4e' as Uuid, userSub: 'admin-sub' };
const LOCATION = { ip: '203.0.113.7', country: 'BO', region: 'C', city: 'Cochabamba' };
const connection = newConnection(
  { id: '0b7d3f5e-1c2a-4e8b-9f6d-3a5c7e9b1d2f' as Uuid, clientId: 'codex', clientName: 'Codex', userSub: 'admin-sub', permissions: ['kanban:read', 'kanban:write'] },
  NOW,
);
const approved = () => ({ connection, grantId: 'grant-1', audit: auditEntry('connection_approved', SESSION, 'ok', NOW, LOCATION) });
const conflict = () => Object.assign(new Error('could not serialize'), { code: '40001' });

let client: PGlite;
let db: Database;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeEach(async () => {
  client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  db = drizzle(client) as unknown as Database;
}, 60_000);

const rows = async (table: string) => (await client.query<Record<string, unknown>>(`SELECT * FROM ${table}`)).rows;

/** The database, with `transaction` failing the first `failures` times; `attempts` counts every call. */
function failingTransactions(error: () => Error, failures: number) {
  let calls = 0;
  const database = new Proxy(db, {
    get: (target, property, receiver) => {
      if (property !== 'transaction') return Reflect.get(target, property, receiver);
      calls += 1;
      return calls <= failures ? () => Promise.reject(error()) : Reflect.get(target, property, receiver);
    },
  });
  return { database, attempts: () => calls };
}

describe('DrizzleConnectionStore', () => {
  it('writes the connection, its permissions as a list, and its audit row together', async () => {
    await new DrizzleConnectionStore(db).create(approved());
    const [row] = await rows('connections');
    expect(row).toMatchObject({ id: connection.id, grant_id: 'grant-1', client_id: 'codex', permissions: 'kanban:read kanban:write', revoked_at: null });
    expect(await rows('audit_entries')).toMatchObject([{ action: 'connection_approved', actor: 'admin-sub', session_id: SESSION.id, outcome: 'ok', city: 'Cochabamba' }]);
  });

  it('keeps no connection when its audit row fails', async () => {
    // The audit row is written second, so a NOT NULL failure there shows the connection is rolled back.
    const audit = { ...approved().audit, actor: null as unknown as string };
    await expect(new DrizzleConnectionStore(db).create({ ...approved(), audit })).rejects.toThrow('connection_store_create_failed_23502');
    expect(await rows('connections')).toHaveLength(0);
    expect(await rows('audit_entries')).toHaveLength(0);
  });

  it('refuses a second connection for the same grant', async () => {
    const store = new DrizzleConnectionStore(db);
    await store.create(approved());
    const other = { ...connection, id: '1c8e4a6f-2d3b-4f9c-8a7e-4b6d8f0c2e3a' as Uuid };
    await expect(store.create({ ...approved(), connection: other })).rejects.toThrow('connection_store_create_failed_23505');
    expect(await rows('audit_entries')).toHaveLength(1);
  });

  it('retries a conflict (40001) and then succeeds', async () => {
    const { database, attempts } = failingTransactions(conflict, 2);
    await new DrizzleConnectionStore(database).create(approved());
    expect(attempts()).toBe(3);
    expect(await rows('connections')).toHaveLength(1);
  });

  it('gives up after three conflicts', async () => {
    const { database } = failingTransactions(conflict, 3);
    await expect(new DrizzleConnectionStore(database).create(approved())).rejects.toThrow('session_conflict');
    expect(await rows('connections')).toHaveLength(0);
  });

  it('reports a failure without the driver message', async () => {
    const { database, attempts } = failingTransactions(() => new Error('password authentication failed for user "admin"'), 1);
    await expect(new DrizzleConnectionStore(database).create(approved())).rejects.toThrow(/^connection_store_create_failed$/);
    expect(attempts()).toBe(1);
  });

  it('writes a refusal as an audit row alone', async () => {
    await new DrizzleConnectionStore(db).recordRefusal(auditEntry('connection_refused', SESSION, 'ok', NOW, LOCATION));
    expect(await rows('connections')).toHaveLength(0);
    expect(await rows('audit_entries')).toMatchObject([{ action: 'connection_refused', actor: 'admin-sub' }]);
  });

  it('finds a connection by its grant, dropping a stored permission the code no longer knows', async () => {
    const store = new DrizzleConnectionStore(db);
    await store.create(approved());
    expect(await store.findByGrantId('grant-1')).toStrictEqual(connection);
    await client.query("UPDATE connections SET permissions = 'kanban:read kanban:delete'");
    expect((await store.findByGrantId('grant-1'))?.permissions).toStrictEqual(['kanban:read']);
    expect(await store.findByGrantId('grant-2')).toBeUndefined();
  });

  it('revokes once with its audit row, and returns the grant every time', async () => {
    const store = new DrizzleConnectionStore(db);
    await store.create(approved());
    const audit = auditEntry('connection_revoked', SESSION, 'ok', NOW, LOCATION);
    expect(await store.revoke(connection.id, audit)).toStrictEqual({ grantId: 'grant-1' });
    expect(await store.revoke(connection.id, { ...audit, at: new Date(NOW.getTime() + 60_000) })).toStrictEqual({ grantId: 'grant-1' });
    expect(await rows('connections')).toMatchObject([{ revoked_at: NOW }]);
    expect((await rows('audit_entries')).map((row) => row.action)).toStrictEqual(['connection_approved', 'connection_revoked']);
    expect(await store.revoke('11111111-1111-4111-8111-111111111111' as Uuid, audit)).toBeUndefined();
  });

  it('deletes connections 30 days after they ended, revoked, past their end or idle, and never an active one', async () => {
    const store = new DrizzleConnectionStore(db);
    const DAY = 24 * 60 * 60_000;
    const at = (days: number) => new Date(NOW.getTime() + days * DAY);
    const variants = { active: {}, revoked: { revokedAt: at(-31) }, expired: { expiresAt: at(-31) }, idle: { lastUsedAt: at(-61) } };
    let index = 0;
    for (const [grantId, changes] of Object.entries(variants)) {
      index += 1;
      const id = `00000000-0000-4000-8000-00000000000${index}` as Uuid;
      await store.create({ connection: { ...connection, id, ...changes }, grantId, audit: approved().audit });
    }
    const { endedBefore, idleSince } = connectionHistoryCutoff(NOW);
    expect(await store.deleteHistory(endedBefore, idleSince)).toBe(3);
    expect((await rows('connections')).map((row) => row.grant_id)).toStrictEqual(['active']);
  });

  it('keeps the connection unrevoked when its audit row fails', async () => {
    const store = new DrizzleConnectionStore(db);
    await store.create(approved());
    const audit = { ...auditEntry('connection_revoked', SESSION, 'ok', NOW, LOCATION), actor: null as unknown as string };
    await expect(store.revoke(connection.id, audit)).rejects.toThrow('connection_store_revoke_failed_23502');
    expect(await rows('connections')).toMatchObject([{ revoked_at: null }]);
  });
});
