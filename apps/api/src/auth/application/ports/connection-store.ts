import type { AuditEntry } from '../../domain/audit-entry.js';
import type { Uuid } from '../../../shared/domain/ids.js';
import type { Connection } from '../../domain/connection.js';

/** Injection token for the ConnectionStore port. */
export const CONNECTION_STORE = Symbol('ConnectionStore');

/** Apps the admin approved, each written together with its audit row in one transaction. */
export interface ConnectionStore {
  /** Saves an approved connection, bound to the OAuth grant that carries its tokens, with its audit row. */
  create(request: { connection: Connection; grantId: string; audit: AuditEntry }): Promise<void>;
  /** Writes the audit row of a refused app; a refusal stores nothing else. */
  recordRefusal(audit: AuditEntry): Promise<void>;
  /** The connection bound to an OAuth grant, whatever its state. */
  findByGrantId(grantId: string): Promise<Connection | undefined>;
  /** Writes last use. */
  touch(connectionId: Uuid, lastUsedAt: Date): Promise<void>;
  /** Every stored connection, newest first. */
  list(): Promise<Connection[]>;
  /**
   * Marks the connection revoked with its audit row, unless it already was (no second row). Returns its grant id,
   * so the caller can delete the grant, or undefined when there is no such connection.
   */
  revoke(connectionId: Uuid, audit: AuditEntry): Promise<{ grantId: string } | undefined>;
  /**
   * Deletes connections revoked or past their absolute end at or before `endedBefore`, or last used at or before
   * `idleSince`, at most one batch per call. Never an active one. Returns how many were deleted.
   */
  deleteHistory(endedBefore: Date, idleSince: Date): Promise<number>;
}
