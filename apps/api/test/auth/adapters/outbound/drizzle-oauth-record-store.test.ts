import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { DrizzleOAuthRecordHistory, DrizzleOAuthRecordStore } from '../../../../src/auth/adapters/outbound/db/drizzle-oauth-record-store.js';
import type { Database } from '../../../../src/auth/adapters/outbound/db/drizzle-session-store.js';
import { applyMigrations } from '../../../../src/platform/db/migrate.js';
import { MAX_ROWS_PER_DELETE } from '../../../../src/platform/db/migrations/steps.js';

const START = new Date('2026-12-24T10:00:00.000Z');
const TOKEN = 'plaintext-token-id-0123456789';

let client: PGlite;
let db: Database;
let now: Date;
const clock = { now: () => now };
const store = (kind: string, database: Database = db) => new DrizzleOAuthRecordStore(database, clock, kind);

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeEach(async () => {
  client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' } });
  db = drizzle(client) as unknown as Database;
  now = START;
}, 60_000);

const minutesLater = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const storedRows = async () => (await client.query<Record<string, unknown>>('SELECT * FROM oauth_records')).rows;

describe('DrizzleOAuthRecordStore', () => {
  it('keeps no plaintext ID in the row and gives it back on find', async () => {
    await store('RefreshToken').upsert(TOKEN, { jti: TOKEN, grantId: 'grant-1', kind: 'RefreshToken' }, 60);
    expect(JSON.stringify(await storedRows())).not.toContain(TOKEN);
    expect(await store('RefreshToken').find(TOKEN)).toStrictEqual({ jti: TOKEN, grantId: 'grant-1', kind: 'RefreshToken' });
    expect(await store('AccessToken').find(TOKEN)).toBeUndefined();
  });

  it("takes the Interaction's ID out of returnTo and the Session cookie out of its session", async () => {
    const payload = { jti: TOKEN, returnTo: `https://api.example/auth/${TOKEN}`, session: { uid: 'u1', cookie: 'session-cookie-value', accountId: 'a' } };
    await store('Interaction').upsert(TOKEN, payload, 60);
    const rows = JSON.stringify(await storedRows());
    expect(rows).not.toContain(TOKEN);
    expect(rows).not.toContain('session-cookie-value');
    expect(await store('Interaction').find(TOKEN)).toStrictEqual({ ...payload, session: { uid: 'u1', accountId: 'a' } });
  });

  it('finds nothing once the record has expired by the clock, also by uid', async () => {
    await store('Session').upsert(TOKEN, { jti: TOKEN, uid: 'session-uid' }, 60);
    now = minutesLater(0.99);
    expect(await store('Session').findByUid('session-uid')).toStrictEqual({ uid: 'session-uid' });
    now = minutesLater(1);
    expect(await store('Session').find(TOKEN)).toBeUndefined();
    expect(await store('Session').findByUid('session-uid')).toBeUndefined();
  });

  it('lets exactly one of two concurrent consumes succeed, and reports consumed afterwards', async () => {
    await store('AuthorizationCode').upsert(TOKEN, { jti: TOKEN }, 60);
    const results = await Promise.allSettled([store('AuthorizationCode').consume(TOKEN), store('AuthorizationCode').consume(TOKEN)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await store('AuthorizationCode').find(TOKEN)).toStrictEqual({ jti: TOKEN, consumed: Math.floor(START.getTime() / 1000) });
  });

  it('never makes a consumed record usable again by saving it again', async () => {
    await store('RefreshToken').upsert(TOKEN, { jti: TOKEN }, 60);
    await store('RefreshToken').consume(TOKEN);
    await store('RefreshToken').upsert(TOKEN, { jti: TOKEN }, 60);
    await expect(store('RefreshToken').consume(TOKEN)).rejects.toThrow('oauth_record_already_consumed');
  });

  it('rejects a consume that conflicts (40001) and then finds the record consumed on its retry', async () => {
    await store('RefreshToken').upsert(TOKEN, { jti: TOKEN }, 60);
    await store('RefreshToken').consume(TOKEN);
    const conflict = Object.assign(new Error('could not serialize'), { code: '40001' });
    let conflicts = 1;
    const racing = new Proxy(db, {
      get: (target, property, receiver) => (property === 'update' && conflicts-- > 0 ? () => { throw conflict; } : Reflect.get(target, property, receiver)),
    });
    await expect(store('RefreshToken', racing).consume(TOKEN)).rejects.toThrow('oauth_record_already_consumed');
    expect(conflicts).toBe(-1);
  });

  it('records a replay entry once and rejects it while it is live, then allows it again', async () => {
    await store('ReplayDetection').upsert('replay-hash', { jti: 'replay-hash', iss: 'client' }, 60);
    await expect(store('ReplayDetection').upsert('replay-hash', { jti: 'replay-hash', iss: 'client' }, 60)).rejects.toThrow('oauth_record_replay_detected');
    now = minutesLater(1);
    await expect(store('ReplayDetection').upsert('replay-hash', { jti: 'replay-hash', iss: 'client' }, 60)).resolves.toBeUndefined();
  });

  it("revokes one grant's records of its own kind and leaves other grants alone", async () => {
    await store('AccessToken').upsert('token-a', { jti: 'token-a', grantId: 'grant-1' }, 60);
    await store('AccessToken').upsert('token-b', { jti: 'token-b', grantId: 'grant-2' }, 60);
    await store('RefreshToken').upsert('token-c', { jti: 'token-c', grantId: 'grant-1' }, 60);
    await store('AccessToken').revokeByGrantId('grant-1');
    expect(await store('AccessToken').find('token-a')).toBeUndefined();
    expect(await store('AccessToken').find('token-b')).toBeDefined();
    expect(await store('RefreshToken').find('token-c')).toBeDefined();
  });

  it('accepts exactly one of two concurrent replay entries for one new ID', async () => {
    const entry = () => store('ReplayDetection').upsert('replay-hash', { jti: 'replay-hash' }, 60);
    const results = await Promise.allSettled([entry(), entry()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  });

  it('revokes a grant with more records than one delete batch holds', async () => {
    await client.exec(`INSERT INTO oauth_records (kind, id_hash, payload, grant_id)
      SELECT 'AccessToken', 'hash-' || n, '{}', 'grant-1' FROM generate_series(1, ${MAX_ROWS_PER_DELETE + 1}) AS n`);
    await store('AccessToken').upsert('token-b', { jti: 'token-b', grantId: 'grant-2' }, 60);
    await store('AccessToken').revokeByGrantId('grant-1');
    expect((await storedRows()).map((row) => row.grant_id)).toStrictEqual(['grant-2']);
  });

  it('refuses device-code lookups, which this API does not support', async () => {
    await expect(store('DeviceCode').findByUserCode()).rejects.toThrow('oauth_record_device_flow_unsupported');
  });
});

describe('DrizzleOAuthRecordHistory', () => {
  it('deletes only expired records: never a live one, a consumed one still live, or one without a lifetime', async () => {
    await store('AccessToken').upsert('expired', { jti: 'expired' }, 60);
    await store('AuthorizationCode').upsert('consumed', { jti: 'consumed' }, 120);
    await store('AuthorizationCode').consume('consumed');
    await store('RefreshToken').upsert('live', { jti: 'live' }, 120);
    await store('Client').upsert('client', { client_id: 'client' });
    const history = new DrizzleOAuthRecordHistory(db);
    expect(await history.deleteExpired(minutesLater(0.99))).toBe(0);
    expect(await history.deleteExpired(minutesLater(1))).toBe(1);
    expect((await storedRows()).map((row) => row.kind).sort()).toStrictEqual(['AuthorizationCode', 'Client', 'RefreshToken']);
    expect(await history.deleteExpired(minutesLater(10 * 24 * 60))).toBe(2);
    expect((await storedRows()).map((row) => row.kind)).toStrictEqual(['Client']);
  });

  it('deletes at most one batch per call', async () => {
    for (let index = 0; index <= MAX_ROWS_PER_DELETE; index += 1) await client.query(`INSERT INTO oauth_records (kind, id_hash, payload, expires_at) VALUES ('AccessToken', 'h${index}', '{}', '2026-01-01T00:00:00Z')`);
    const history = new DrizzleOAuthRecordHistory(db);
    expect(await history.deleteExpired(START)).toBe(MAX_ROWS_PER_DELETE);
    expect(await history.deleteExpired(START)).toBe(1);
  });
});
