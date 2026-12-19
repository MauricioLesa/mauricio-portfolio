import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { Uuid } from '../../../../shared/domain/ids.js';
import { SessionConflictError, type SessionStore } from '../../../application/ports/session-store.js';
import type { AuditEntry } from '../../../domain/audit-entry.js';
import type { ClientLocation } from '../../../domain/client-location.js';
import { MAX_ROWS_PER_DELETE } from '../../../../platform/db/migrations/steps.js';
import type { Role } from '../../../domain/permissions.js';
import { ROLES } from '../../../domain/permissions.js';
import type { Session } from '../../../domain/session.js';
import { auditEntries, sessions } from './schema.js';

/** Any Drizzle PostgreSQL database: node-postgres against DSQL, PGlite in tests. */
export type Database = PgDatabase<PgQueryResultHKT>;

/** Batches one cleanup run deletes at most per table, so a run stays short; the next run takes the rest. */
const MAX_DELETE_BATCHES = 10;

/** DSQL's optimistic-concurrency conflict. */
const SERIALIZATION_FAILURE = '40001';

/** A store failure that carries only the operation and the SQLSTATE code: never the query, its parameters or the driver message. */
export class SessionStoreError extends Error {
  constructor(operation: string, sqlState: string | undefined) {
    super(`session_store_${operation}_failed${sqlState === undefined ? '' : `_${sqlState}`}`);
    this.name = 'SessionStoreError';
  }
}

/** The SHA-256 of the cookie's session key, in hex; the key itself is never stored (FR-027). */
function hashKey(sessionKey: string): string {
  return createHash('sha256').update(sessionKey, 'utf8').digest('hex');
}

/** The location columns of a row. */
function locationRow(location: ClientLocation) {
  return { ip: location.ip, country: location.country, region: location.region, city: location.city };
}

/** The PostgreSQL error code of a driver error, also when Drizzle wrapped it. */
function errorCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Error || (typeof current === 'object' && current !== null); ) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
    if (current === undefined) break;
  }
  return undefined;
}

/** Runs one store operation, turning a conflict into SessionConflictError and anything else into a SessionStoreError. */
async function guarded<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code = errorCode(error);
    if (code === SERIALIZATION_FAILURE) throw new SessionConflictError();
    throw new SessionStoreError(operation, code !== undefined && /^[0-9A-Z]{5}$/.test(code) ? code : undefined);
  }
}

/** An audit row ready to insert. */
function auditRow(entry: AuditEntry) {
  return {
    id: randomUUID(),
    at: entry.at,
    actor: entry.actor,
    sessionId: entry.sessionId,
    action: entry.action,
    outcome: entry.outcome,
    ...locationRow(entry.location),
  };
}

/** SessionStore over Drizzle: hashed keys, and every change written with its audit row in one transaction (FR-053, SR-14). */
export class DrizzleSessionStore implements SessionStore {
  constructor(private readonly db: Database) {}

  async create(request: { session: Session; sessionKey: string; audit: AuditEntry; replaced?: { sessionId: Uuid; audit: AuditEntry } }): Promise<void> {
    const { session } = request;
    await guarded('create', () =>
      this.db.transaction(async (tx) => {
        if (request.replaced !== undefined) {
          const revoked = await tx
            .update(sessions)
            .set({ revokedAt: request.replaced.audit.at })
            .where(and(eq(sessions.id, request.replaced.sessionId), isNull(sessions.revokedAt)))
            .returning({ id: sessions.id });
          if (revoked.length > 0) await tx.insert(auditEntries).values(auditRow(request.replaced.audit));
        }
        await tx.insert(sessions).values({
          id: session.id,
          idHash: hashKey(request.sessionKey),
          userSub: session.userSub,
          role: session.role,
          email: session.email,
          csrfToken: session.csrfToken,
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          expiresAt: session.expiresAt,
          revokedAt: session.revokedAt,
          ...locationRow(session.location),
        });
        await tx.insert(auditEntries).values(auditRow(request.audit));
      }),
    );
  }

  async findByKey(sessionKey: string): Promise<Session | undefined> {
    const [row] = await guarded('find', () => this.db.select().from(sessions).where(eq(sessions.idHash, hashKey(sessionKey))).limit(1));
    if (row === undefined) return undefined;
    // A role this API doesn't know is treated as no session rather than trusted.
    if (!(ROLES as readonly string[]).includes(row.role)) return undefined;
    return {
      id: row.id as Uuid,
      userSub: row.userSub,
      role: row.role as Role,
      email: row.email,
      csrfToken: row.csrfToken,
      createdAt: row.createdAt,
      lastSeenAt: row.lastSeenAt,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      location: { ip: row.ip, country: row.country, region: row.region, city: row.city },
    };
  }

  async touch(sessionId: Uuid, lastSeenAt: Date): Promise<void> {
    await guarded('touch', () => this.db.update(sessions).set({ lastSeenAt }).where(eq(sessions.id, sessionId)));
  }

  async revoke(sessionId: Uuid, audit: AuditEntry): Promise<boolean> {
    return guarded('revoke', () =>
      this.db.transaction(async (tx) => {
        const revoked = await tx
          .update(sessions)
          .set({ revokedAt: audit.at })
          .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
          .returning({ id: sessions.id });
        if (revoked.length === 0) return false;
        await tx.insert(auditEntries).values(auditRow(audit));
        return true;
      }),
    );
  }

  async deleteHistory(endedBefore: Date, idleSince: Date): Promise<{ sessions: number; auditEntries: number }> {
    // Each batch is its own transaction, under DSQL's 3,000-row limit.
    const ended = or(lte(sessions.revokedAt, endedBefore), lte(sessions.expiresAt, endedBefore), lte(sessions.lastSeenAt, idleSince));
    let deletedSessions = 0;
    for (let batch = 0; batch < MAX_DELETE_BATCHES; batch += 1) {
      const ids = await guarded('delete_history', () =>
        this.db.select({ id: sessions.id }).from(sessions).where(ended).limit(MAX_ROWS_PER_DELETE),
      );
      if (ids.length === 0) break;
      // The condition again, in case a row changed since it was selected.
      const deleted = await guarded('delete_history', () =>
        this.db.delete(sessions).where(and(inArray(sessions.id, ids.map((row) => row.id)), ended)).returning({ id: sessions.id }),
      );
      deletedSessions += deleted.length;
      if (ids.length < MAX_ROWS_PER_DELETE) break;
    }

    let deletedAudit = 0;
    for (let batch = 0; batch < MAX_DELETE_BATCHES; batch += 1) {
      // The API may not delete audit rows itself (SR-14); this function deletes only rows past retention.
      const rows = await guarded('delete_history', () =>
        this.db.execute<{ deleted: number }>(sql`SELECT delete_expired_audit_entries(${endedBefore.toISOString()}::timestamptz, ${MAX_ROWS_PER_DELETE}) AS deleted`),
      );
      const deleted = Number((rows as unknown as { rows: Array<{ deleted: number }> }).rows[0]?.deleted ?? 0);
      deletedAudit += deleted;
      if (deleted < MAX_ROWS_PER_DELETE) break;
    }
    return { sessions: deletedSessions, auditEntries: deletedAudit };
  }
}
