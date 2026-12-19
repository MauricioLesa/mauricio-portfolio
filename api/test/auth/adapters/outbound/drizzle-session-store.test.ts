import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Database, DrizzleSessionStore, SessionStoreError } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { SessionConflictError } from '../../../../src/auth/application/ports/session-store.js';
import { auditEntry } from '../../../../src/auth/domain/audit-entry.js';
import { newSession, type Session } from '../../../../src/auth/domain/session.js';
import type { Uuid } from '../../../../src/shared/domain/ids.js';

const MIGRATION = readFileSync(new URL('../../../../src/platform/db/migrations/0001_sessions_and_audit.sql', import.meta.url), 'utf8');
const NOW = new Date('2026-12-16T10:00:00.000Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

let client: PGlite;
let store: DrizzleSessionStore;

beforeEach(async () => {
  client = new PGlite();
  await client.exec(MIGRATION);
  store = new DrizzleSessionStore(drizzle(client) as unknown as Database);
});

/** A new admin session with a numbered ID. */
function session(number: number): Session {
  return newSession(
    { id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}` as Uuid, userSub: 'user-1', role: 'admin', email: 'a@example.com', csrfToken: `csrf-${number}` },
    NOW,
  );
}

/** Saves a session under `key-<number>` with its sign-in audit row. */
async function saved(number: number): Promise<Session> {
  const created = session(number);
  await store.create({ session: created, sessionKey: `key-${number}`, audit: auditEntry('sign_in', created, 'ok', NOW) });
  return created;
}

/** Rows of a table. */
async function rows(table: string): Promise<Array<Record<string, unknown>>> {
  return (await client.query<Record<string, unknown>>(`SELECT * FROM ${table}`)).rows;
}

describe('DrizzleSessionStore', () => {
  it('stores only the SHA-256 of the session key, and finds the session by the key', async () => {
    const created = await saved(1);
    const [row] = await rows('sessions');
    expect(Buffer.from(row!.id_hash as Uint8Array)).toStrictEqual(createHash('sha256').update('key-1').digest());
    expect(JSON.stringify(await rows('sessions'))).not.toContain('key-1');
    expect(await store.findByKey('key-1')).toStrictEqual(created);
    expect(await store.findByKey('key-2')).toBeUndefined();
  });

  it('writes the session and its audit row together, and revokes the replaced session with its own row', async () => {
    const old = await saved(1);
    const created = session(2);
    await store.create({
      session: created,
      sessionKey: 'key-2',
      audit: auditEntry('sign_in', created, 'ok', NOW),
      replaced: { sessionId: old.id, audit: auditEntry('session_revoked', old, 'replaced', NOW) },
    });
    expect((await store.findByKey('key-1'))?.revokedAt).toStrictEqual(NOW);
    expect((await rows('audit_entries')).map((row) => [row.action, row.outcome])).toStrictEqual([['sign_in', 'ok'], ['session_revoked', 'replaced'], ['sign_in', 'ok']]);
  });

  it('rolls the session change back when its audit row fails (SR-14)', async () => {
    const created = await saved(1);
    await client.exec("ALTER TABLE audit_entries ADD CONSTRAINT refuse_sign_out CHECK (action <> 'sign_out')");
    await expect(store.revoke(created.id, auditEntry('sign_out', created, 'ok', NOW))).rejects.toBeInstanceOf(SessionStoreError);
    expect((await store.findByKey('key-1'))?.revokedAt).toBeNull();
  });

  it('revokes once: a second revoke writes no second audit row', async () => {
    const created = await saved(1);
    expect(await store.revoke(created.id, auditEntry('sign_out', created, 'ok', NOW))).toBe(true);
    expect(await store.revoke(created.id, auditEntry('sign_out', created, 'ok', NOW))).toBe(false);
    expect((await rows('audit_entries')).filter((row) => row.action === 'sign_out')).toHaveLength(1);
  });

  it('writes last-seen', async () => {
    const created = await saved(1);
    await store.touch(created.id, later(5));
    expect((await store.findByKey('key-1'))?.lastSeenAt).toStrictEqual(later(5));
  });

  it('deletes revoked, expired and idle sessions and keeps the audit log', async () => {
    const revoked = await saved(1);
    await store.revoke(revoked.id, auditEntry('sign_out', revoked, 'ok', NOW));
    await saved(2);
    const active = await saved(3);
    await store.touch(active.id, later(40));
    const auditRows = (await rows('audit_entries')).length;
    expect(await store.deleteEnded(later(45), later(15))).toBe(2);
    expect((await rows('sessions')).map((row) => row.id)).toStrictEqual([active.id]);
    expect(await rows('audit_entries')).toHaveLength(auditRows);
  });

  it('treats a role it does not know as no session', async () => {
    await saved(1);
    await client.exec("UPDATE sessions SET role = 'superuser'");
    expect(await store.findByKey('key-1')).toBeUndefined();
  });
});

describe('DrizzleSessionStore errors', () => {
  /** A store over a database whose every query fails with the given error. */
  function failingStore(error: unknown): DrizzleSessionStore {
    const failing = new Proxy({}, { get: () => () => { throw error; } });
    return new DrizzleSessionStore(failing as Database);
  }

  it('turns a serialization failure (40001), even wrapped, into SessionConflictError', async () => {
    const wrapped = Object.assign(new Error('Failed query: update ... params: secret'), { cause: Object.assign(new Error('could not serialize'), { code: '40001' }) });
    await expect(failingStore(wrapped).touch('00000000-0000-4000-8000-000000000001' as Uuid, NOW)).rejects.toBeInstanceOf(SessionConflictError);
  });

  it('never passes the query, its parameters or the driver message on', async () => {
    const error = new Error('Failed query: select ... params: key-hash,csrf-value');
    const thrown = await failingStore(error).findByKey('key-1').catch((caught: Error) => caught);
    expect(thrown).toBeInstanceOf(SessionStoreError);
    expect((thrown as Error).message).toBe('session_store_find_failed');
    const withCode = await failingStore(Object.assign(new Error('params: secret'), { code: '23505' })).findByKey('k').catch((caught: Error) => caught);
    expect((withCode as Error).message).toBe('session_store_find_failed_23505');
    expect((thrown as Error).cause).toBeUndefined();
  });
});
