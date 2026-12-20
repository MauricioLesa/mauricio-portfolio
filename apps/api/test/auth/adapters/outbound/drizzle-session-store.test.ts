import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Database, DrizzleSessionStore, SessionStoreError } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { SessionConflictError } from '../../../../src/auth/application/ports/session-store.js';
import { auditEntry } from '../../../../src/auth/domain/audit-entry.js';
import { historyCutoff, newSession, type Session } from '../../../../src/auth/domain/session.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import type { Uuid } from '../../../../src/shared/domain/ids.js';

// Well in the past: the database deletes audit entries only 30 days before its own clock.
const NOW = new Date('2025-12-16T10:00:00.000Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const DAY_MINUTES = 24 * 60;
const LOCATION = { ip: '203.0.113.7', country: 'BO', region: 'C', city: 'Cochabamba' };

let client: PGlite;
let store: DrizzleSessionStore;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeEach(async () => {
  client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  store = new DrizzleSessionStore(drizzle(client) as unknown as Database);
}, 60_000);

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
    expect(row!.id_hash).toBe(createHash('sha256').update('key-1').digest('hex'));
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

  it('stores the sign-in location on the session and its audit row', async () => {
    const created = newSession({ ...session(1), location: LOCATION }, NOW);
    await store.create({ session: created, sessionKey: 'key-1', audit: auditEntry('sign_in', created, 'ok', NOW, LOCATION) });
    expect((await store.findByKey('key-1'))?.location).toStrictEqual(LOCATION);
    expect(await rows('audit_entries')).toMatchObject([LOCATION]);
  });

  it('keeps ended sessions and audit entries 29 days, deletes them from 30, and never deletes an active session', async () => {
    const revokedLong = await saved(1);
    await store.revoke(revokedLong.id, auditEntry('sign_out', revokedLong, 'ok', NOW));
    const revokedRecent = await saved(2);
    await store.revoke(revokedRecent.id, auditEntry('sign_out', revokedRecent, 'ok', later(DAY_MINUTES)));
    // Cleanup 30 days after NOW: the first revocation is exactly 30 days old, the second 29.
    const now = later(30 * DAY_MINUTES);
    const active = newSession(session(3), now);
    await store.create({ session: active, sessionKey: 'key-3', audit: auditEntry('sign_in', active, 'ok', now) });
    const { endedBefore, idleSince } = historyCutoff(now);
    expect(await store.deleteHistory(endedBefore, idleSince)).toStrictEqual({ sessions: 1, auditEntries: 3 });
    expect((await rows('sessions')).map((row) => row.id).sort()).toStrictEqual([revokedRecent.id, active.id].sort());
    expect((await rows('audit_entries')).map((row) => row.action)).toStrictEqual(['sign_out', 'sign_in']);
  });

  it('deletes expired and idle sessions once they ended 30 days ago', async () => {
    await saved(1);
    const idle = later(30 * DAY_MINUTES + 30);
    // Ended by idleness at NOW + 30 minutes: kept a minute before the 30 days are up, deleted at them.
    expect((await store.deleteHistory(...Object.values(historyCutoff(new Date(idle.getTime() - 60_000))) as [Date, Date])).sessions).toBe(0);
    expect((await store.deleteHistory(...Object.values(historyCutoff(idle)) as [Date, Date])).sessions).toBe(1);
  });

  it('lets the database delete only audit entries past retention by its own clock, whatever cutoff it is given', async () => {
    const recent = newSession(session(1), new Date());
    await store.create({ session: recent, sessionKey: 'key-1', audit: auditEntry('sign_in', recent, 'ok', new Date()) });
    expect((await store.deleteHistory(new Date('2100-01-01T00:00:00.000Z'), new Date(0))).auditEntries).toBe(0);
    expect(await rows('audit_entries')).toHaveLength(1);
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
