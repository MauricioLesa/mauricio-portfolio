import type { Uuid } from '../../../shared/domain/ids.js';
import type { AuditEntry } from '../../domain/audit-entry.js';
import type { Session } from '../../domain/session.js';

/** Injection token for the SessionStore port. */
export const SESSION_STORE = Symbol('SessionStore');

/** Thrown when the database reports a concurrent update (DSQL 40001); the caller may carry on. */
export class SessionConflictError extends Error {
  constructor() {
    super('session_conflict');
    this.name = 'SessionConflictError';
  }
}

/**
 * Sessions and their audit rows. The store keeps only a hash of the session key, and writes every
 * change together with its audit row in one transaction (FR-053).
 */
export interface SessionStore {
  /** Saves a new session and its audit row; also revokes `replaced`, with its own audit row, in the same transaction,
   * unless it was revoked meanwhile (no second audit row). */
  create(request: { session: Session; sessionKey: string; audit: AuditEntry; replaced?: { sessionId: Uuid; audit: AuditEntry } }): Promise<void>;
  findByKey(sessionKey: string): Promise<Session | undefined>;
  /** Writes last-seen. */
  touch(sessionId: Uuid, lastSeenAt: Date): Promise<void>;
  /** Revokes the session with its audit row; false when it was already revoked. */
  revoke(sessionId: Uuid, audit: AuditEntry): Promise<boolean>;
  /**
   * Deletes the history older than the retention period: sessions revoked or past their absolute end at
   * or before `endedBefore`, or last seen at or before `idleSince`, and audit entries at or before
   * `endedBefore`, at most one batch of each per call. Never an active session. Returns how many of each were deleted.
   */
  deleteHistory(endedBefore: Date, idleSince: Date): Promise<{ sessions: number; auditEntries: number }>;
}
