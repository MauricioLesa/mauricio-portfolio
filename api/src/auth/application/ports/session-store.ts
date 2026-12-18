import type { Uuid } from '../../../shared/domain/ids.js';
import type { AuditEntry } from '../../domain/audit-entry.js';
import type { Session } from '../../domain/session.js';
import type { Role } from '../../domain/permissions.js';

/** Injection token for the SessionStore port. */
export const SESSION_STORE = Symbol('SessionStore');

/** A session with its encrypted refresh token, as read from the store. */
export interface StoredSession {
  readonly session: Session;
  readonly refreshTokenCiphertext: string;
}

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
  create(request: {
    session: Session;
    sessionKey: string;
    refreshTokenCiphertext: string;
    audit: AuditEntry;
    replaced?: { sessionId: Uuid; audit: AuditEntry };
  }): Promise<void>;
  findByKey(sessionKey: string): Promise<StoredSession | undefined>;
  /** Writes last-seen. */
  touch(sessionId: Uuid, lastSeenAt: Date): Promise<void>;
  /** Sets `refreshingUntil` only if it is empty or past, and commits; true when this caller won. */
  claimRefresh(sessionId: Uuid, now: Date, until: Date): Promise<boolean>;
  /**
   * Stores the confirmed role, a rotated refresh token if any, and clears the claim, only while
   * `refreshing_until` still equals `claim`; false when another refresher took over.
   */
  completeRefresh(
    sessionId: Uuid,
    claim: Date,
    result: { role: Role; roleConfirmedAt: Date; refreshTokenCiphertext?: string },
  ): Promise<boolean>;
  /** Revokes the session with its audit row; with `claim`, only while `refreshing_until` still equals it. Returns whether it revoked. */
  revoke(sessionId: Uuid, audit: AuditEntry, claim?: Date): Promise<boolean>;
  /** Deletes sessions revoked, past their absolute end or idle since before `idleSince`; returns how many. */
  deleteEnded(now: Date, idleSince: Date): Promise<number>;
}
