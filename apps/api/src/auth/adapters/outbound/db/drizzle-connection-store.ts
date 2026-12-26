import { and, desc, eq, inArray, lte, or } from 'drizzle-orm';
import { errorCode, SERIALIZATION_FAILURE } from '../../../../platform/db/database-errors.js';
import { MAX_ROWS_PER_DELETE } from '../../../../platform/db/migrations/steps.js';
import { withConflictRetry } from '../../../application/conflict-retry.js';
import type { ConnectionStore } from '../../../application/ports/connection-store.js';
import { SessionConflictError } from '../../../application/ports/session-store.js';
import type { AuditEntry } from '../../../domain/audit-entry.js';
import type { Connection } from '../../../domain/connection.js';
import { PERMISSIONS, type Permission } from '../../../domain/permissions.js';
import type { Uuid } from '../../../../shared/domain/ids.js';
import { auditRow } from './audit-rows.js';
import type { Database } from './drizzle-session-store.js';
import { auditEntries, connections } from './schema.js';

/** A store failure that carries only the operation and the SQLSTATE code, never the query or its parameters. */
export class ConnectionStoreError extends Error {
  constructor(operation: string, sqlState?: string) {
    super(`connection_store_${operation}_failed${sqlState === undefined ? '' : `_${sqlState}`}`);
    this.name = 'ConnectionStoreError';
  }
}

/** Runs one write, retrying a DSQL conflict, and turning anything else into a ConnectionStoreError. */
function guarded<T>(operation: string, run: () => Promise<T>): Promise<T> {
  return withConflictRetry(async () => {
    try {
      return await run();
    } catch (error) {
      const code = errorCode(error);
      if (code === SERIALIZATION_FAILURE) throw new SessionConflictError();
      throw new ConnectionStoreError(operation, code !== undefined && /^[0-9A-Z]{5}$/.test(code) ? code : undefined);
    }
  });
}

/** The most connections the list shows; one admin approves a handful of apps, and cleanup deletes ended ones. */
const MAX_LISTED = 200;

/** A stored row as a Connection; a permission the code no longer knows is dropped rather than trusted. */
function connectionOf(row: typeof connections.$inferSelect): Connection {
  const known = (permission: string): permission is Permission => (PERMISSIONS as readonly string[]).includes(permission);
  return {
    id: row.id as Uuid,
    clientId: row.clientId,
    clientName: row.clientName,
    userSub: row.userSub,
    permissions: row.permissions.split(' ').filter(known),
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  };
}

/** ConnectionStore over Drizzle: each connection written with its audit row in one transaction. */
export class DrizzleConnectionStore implements ConnectionStore {
  constructor(private readonly db: Database) {}

  async create(request: { connection: Connection; grantId: string; audit: AuditEntry }): Promise<void> {
    const { connection } = request;
    await guarded('create', () =>
      this.db.transaction(async (tx) => {
        await tx.insert(connections).values({
          id: connection.id,
          grantId: request.grantId,
          clientId: connection.clientId,
          clientName: connection.clientName,
          userSub: connection.userSub,
          permissions: connection.permissions.join(' '),
          createdAt: connection.createdAt,
          lastUsedAt: connection.lastUsedAt,
          expiresAt: connection.expiresAt,
          revokedAt: connection.revokedAt,
        });
        await tx.insert(auditEntries).values(auditRow(request.audit));
      }),
    );
  }

  async recordRefusal(audit: AuditEntry): Promise<void> {
    await guarded('record_refusal', async () => {
      await this.db.insert(auditEntries).values(auditRow(audit));
    });
  }

  async findByGrantId(grantId: string): Promise<Connection | undefined> {
    const [row] = await guarded('find', () => this.db.select().from(connections).where(eq(connections.grantId, grantId)).limit(1));
    return row === undefined ? undefined : connectionOf(row);
  }

  async touch(connectionId: Uuid, lastUsedAt: Date): Promise<void> {
    await guarded('touch', async () => {
      await this.db.update(connections).set({ lastUsedAt }).where(eq(connections.id, connectionId));
    });
  }

  async list(): Promise<Connection[]> {
    const rows = await guarded('list', () => this.db.select().from(connections).orderBy(desc(connections.createdAt)).limit(MAX_LISTED));
    return rows.map(connectionOf);
  }

  async revoke(connectionId: Uuid, audit: AuditEntry): Promise<{ grantId: string } | undefined> {
    return guarded('revoke', () =>
      this.db.transaction(async (tx) => {
        const [row] = await tx.select({ grantId: connections.grantId, revokedAt: connections.revokedAt }).from(connections).where(eq(connections.id, connectionId)).limit(1);
        if (row === undefined) return undefined;
        // Revoking again writes nothing, but still returns the grant so a failed grant deletion can be retried.
        if (row.revokedAt === null) {
          await tx.update(connections).set({ revokedAt: audit.at }).where(eq(connections.id, connectionId));
          await tx.insert(auditEntries).values(auditRow(audit));
        }
        return { grantId: row.grantId };
      }),
    );
  }

  async deleteHistory(endedBefore: Date, idleSince: Date): Promise<number> {
    // One batch per run under DSQL's row limit, as for sessions; the next hourly run takes any rest.
    const ended = or(lte(connections.revokedAt, endedBefore), lte(connections.expiresAt, endedBefore), lte(connections.lastUsedAt, idleSince));
    const ids = await guarded('delete_history', () => this.db.select({ id: connections.id }).from(connections).where(ended).limit(MAX_ROWS_PER_DELETE));
    if (ids.length === 0) return 0;
    // The condition again, in case the connection was used since it was selected.
    const deleted = await guarded('delete_history', () =>
      this.db.delete(connections).where(and(inArray(connections.id, ids.map((row) => row.id)), ended)).returning({ id: connections.id }),
    );
    return deleted.length;
  }
}
