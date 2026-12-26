import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type { Adapter, AdapterPayload } from 'oidc-provider';
import type { OAuthRecordHistory } from '../../../application/ports/oauth-record-history.js';
import { errorCode, SERIALIZATION_FAILURE } from '../../../../platform/db/database-errors.js';
import { MAX_ROWS_PER_DELETE } from '../../../../platform/db/migrations/steps.js';
import type { Clock } from '../../../../shared/application/ports/clock.js';
import { withConflictRetry } from '../../../application/conflict-retry.js';
import { SessionConflictError } from '../../../application/ports/session-store.js';
import { type Database, hashKey } from './drizzle-session-store.js';
import { oauthRecords } from './schema.js';

/** A store failure that carries only the operation and the SQLSTATE code, never the query or its parameters. */
export class OAuthRecordStoreError extends Error {
  constructor(operation: string, sqlState?: string) {
    super(`oauth_record_store_${operation}_failed${sqlState === undefined ? '' : `_${sqlState}`}`);
    this.name = 'OAuthRecordStoreError';
  }
}

/** A request the store refuses on purpose: a second consume, a live replay entry, or a device-code lookup. */
export class OAuthRecordRejectedError extends Error {
  constructor(reason: 'already_consumed' | 'replay_detected' | 'device_flow_unsupported') {
    super(`oauth_record_${reason}`);
    this.name = 'OAuthRecordRejectedError';
  }
}

/** Runs one query, turning a conflict into SessionConflictError (so withConflictRetry retries it) and anything else into OAuthRecordStoreError. */
async function guarded<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code = errorCode(error);
    if (code === SERIALIZATION_FAILURE) throw new SessionConflictError();
    throw new OAuthRecordStoreError(operation, code !== undefined && /^[0-9A-Z]{5}$/.test(code) ? code : undefined);
  }
}

/** Seconds since the epoch, the unit oidc-provider uses for `consumed`. */
const epochSeconds = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * oidc-provider's storage on `oauth_records`. The record's ID can be the token or cookie itself, so the row
 * keeps only its SHA-256, and every copy of the ID the library puts in the payload is taken out before saving
 * and put back from the looked-up ID on reading.
 */
export class DrizzleOAuthRecordStore implements Adapter {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly kind: string,
  ) {}

  async upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    const now = this.clock.now();
    // consumed_at is left as it is, so saving a record again can never make it usable again.
    const changes = {
      payload: JSON.stringify(this.withoutId(id, payload)),
      grantId: payload.grantId ?? null,
      uid: this.kind === 'Session' ? (payload.uid ?? null) : null,
      expiresAt: typeof expiresIn === 'number' ? new Date(now.getTime() + expiresIn * 1000) : null,
    };
    // Read, then insert or update, in one transaction rather than INSERT ... ON CONFLICT, whose support in DSQL
    // isn't established. Two writers of one new ID: DSQL fails the loser with 40001, which is retried.
    const written = await withConflictRetry(() =>
      guarded('upsert', () =>
        this.db.transaction(async (tx) => {
          const [existing] = await tx.select({ expiresAt: oauthRecords.expiresAt }).from(oauthRecords).where(this.byId(id)).limit(1);
          if (existing === undefined) {
            await tx.insert(oauthRecords).values({ kind: this.kind, idHash: hashKey(id), ...changes });
            return true;
          }
          // A replay entry that is still live is the replay itself.
          if (this.kind === 'ReplayDetection' && (existing.expiresAt === null || existing.expiresAt > now)) return false;
          await tx.update(oauthRecords).set(changes).where(this.byId(id));
          return true;
        }),
      ),
    );
    if (!written) throw new OAuthRecordRejectedError('replay_detected');
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    const [row] = await guarded('find', () =>
      this.db.select().from(oauthRecords).where(and(this.byId(id), this.live(this.clock.now()))).limit(1),
    );
    return row === undefined ? undefined : this.payloadOf(id, row);
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    // Only Sessions are looked up by uid. Their ID isn't needed by the callers, which only read the session.
    const [row] = await guarded('find_by_uid', () =>
      this.db
        .select()
        .from(oauthRecords)
        .where(and(eq(oauthRecords.kind, this.kind), eq(oauthRecords.uid, uid), this.live(this.clock.now())))
        .limit(1),
    );
    return row === undefined ? undefined : this.payloadOf(undefined, row);
  }

  async findByUserCode(): Promise<undefined> {
    throw new OAuthRecordRejectedError('device_flow_unsupported');
  }

  async consume(id: string): Promise<void> {
    // Marks the record only if no one has; under DSQL the loser of a race gets 40001, and its retry finds it consumed.
    const consumed = await withConflictRetry(() => {
      const now = this.clock.now();
      return guarded('consume', () =>
        this.db
          .update(oauthRecords)
          .set({ consumedAt: now })
          .where(and(this.byId(id), isNull(oauthRecords.consumedAt), this.live(now)))
          .returning({ kind: oauthRecords.kind }),
      );
    });
    if (consumed.length === 0) throw new OAuthRecordRejectedError('already_consumed');
  }

  async destroy(id: string): Promise<void> {
    await withConflictRetry(() => guarded('destroy', () => this.db.delete(oauthRecords).where(this.byId(id))));
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    // In batches under DSQL's per-transaction row limit: a grant keeps every rotated token until it expires.
    const ofGrant = and(eq(oauthRecords.kind, this.kind), eq(oauthRecords.grantId, grantId));
    for (;;) {
      const batch = await guarded('revoke_select', () =>
        this.db.select({ idHash: oauthRecords.idHash }).from(oauthRecords).where(ofGrant).limit(MAX_ROWS_PER_DELETE),
      );
      if (batch.length === 0) return;
      const hashes = batch.map((row) => row.idHash);
      await withConflictRetry(() => guarded('revoke', () => this.db.delete(oauthRecords).where(and(ofGrant, inArray(oauthRecords.idHash, hashes)))));
      if (batch.length < MAX_ROWS_PER_DELETE) return;
    }
  }

  /** The payload with every copy of the record's own ID, and the Interaction's copy of the session cookie, taken out. */
  private withoutId(id: string, payload: AdapterPayload): Record<string, unknown> {
    const rest = structuredClone(payload) as Record<string, unknown> & { returnTo?: unknown; session?: Record<string, unknown> };
    delete rest.jti;
    delete rest.consumed;
    if (this.kind === 'Interaction') {
      // returnTo ends with the Interaction's ID, which is also its cookie; session.cookie is the Session's ID.
      if (typeof rest.returnTo === 'string' && rest.returnTo.endsWith(`/${id}`)) rest.returnTo = rest.returnTo.slice(0, -id.length);
      if (typeof rest.session === 'object' && rest.session !== null) delete rest.session.cookie;
    }
    return rest;
  }

  /** The stored payload as the library expects it: its ID back where it was, and `consumed` set once consumed. */
  private payloadOf(id: string | undefined, row: typeof oauthRecords.$inferSelect): AdapterPayload {
    const payload = JSON.parse(row.payload) as AdapterPayload & { returnTo?: string };
    // A Client's payload is its metadata, which never held a jti.
    if (id !== undefined && this.kind !== 'Client') payload.jti = id;
    if (id !== undefined && this.kind === 'Interaction' && payload.returnTo?.endsWith('/')) payload.returnTo += id;
    if (row.consumedAt !== null) payload.consumed = epochSeconds(row.consumedAt);
    return payload;
  }

  private byId(id: string) {
    return and(eq(oauthRecords.kind, this.kind), eq(oauthRecords.idHash, hashKey(id)));
  }

  /** Not expired by our clock; a record saved without a lifetime never expires. */
  private live(now: Date) {
    return or(isNull(oauthRecords.expiresAt), gt(oauthRecords.expiresAt, now));
  }
}

/** Cleanup of `oauth_records`: deletes only records whose lifetime has ended. */
export class DrizzleOAuthRecordHistory implements OAuthRecordHistory {
  constructor(private readonly db: Database) {}

  async deleteExpired(now: Date): Promise<number> {
    // A record without a lifetime never expires, so it is never deleted here.
    const expired = and(isNotNull(oauthRecords.expiresAt), lte(oauthRecords.expiresAt, now));
    const batch = await guarded('delete_expired', () =>
      this.db.select({ kind: oauthRecords.kind, idHash: oauthRecords.idHash }).from(oauthRecords).where(expired).limit(MAX_ROWS_PER_DELETE),
    );
    if (batch.length === 0) return 0;
    // By hash, then by kind and the expiry again, so only the selected expired rows can go.
    const deleted = await guarded('delete_expired', () =>
      this.db
        .delete(oauthRecords)
        .where(and(expired, inArray(oauthRecords.idHash, batch.map((row) => row.idHash)), inArray(oauthRecords.kind, [...new Set(batch.map((row) => row.kind))])))
        .returning({ kind: oauthRecords.kind }),
    );
    return deleted.length;
  }
}

/** Builds the store for one oidc-provider model, such as RefreshToken. */
export type OAuthRecordAdapter = (kind: string) => Adapter;

/** The adapter factory oidc-provider takes: one store per record kind, over one database and clock. */
export function oauthRecordAdapter(db: Database, clock: Clock): OAuthRecordAdapter {
  return (kind) => new DrizzleOAuthRecordStore(db, clock, kind);
}
