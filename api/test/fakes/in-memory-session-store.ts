import type { Uuid } from '../../src/shared/domain/ids.js';
import type { AuditEntry } from '../../src/auth/domain/audit-entry.js';
import type { Role } from '../../src/auth/domain/permissions.js';
import type { Session } from '../../src/auth/domain/session.js';
import { SessionConflictError, type SessionStore, type StoredSession } from '../../src/auth/application/ports/session-store.js';

/** A SessionStore in memory with the same rules as the real one, plus switches to fail on purpose. */
export class InMemorySessionStore implements SessionStore {
  readonly sessions = new Map<string, StoredSession>();
  readonly audit: AuditEntry[] = [];
  touches = 0;
  failCreate = false;
  conflictOnClaim = false;
  conflictOnTouch = false;
  /** How many of the next completeRefresh calls fail with a conflict. */
  conflictsOnCompleteRefresh = 0;
  /** How many of the next create calls fail with a conflict. */
  conflictsOnCreate = 0;
  /** How many of the next revoke calls fail with a conflict. */
  conflictsOnRevoke = 0;
  createCalls = 0;
  revokeCalls = 0;

  async create(request: {
    session: Session;
    sessionKey: string;
    refreshTokenCiphertext: string;
    audit: AuditEntry;
    replaced?: { sessionId: Uuid; audit: AuditEntry };
  }): Promise<void> {
    this.createCalls += 1;
    if (this.failCreate) throw new Error('database_unavailable');
    if (this.conflictsOnCreate > 0) {
      this.conflictsOnCreate -= 1;
      throw new SessionConflictError();
    }
    if (request.replaced !== undefined) {
      this.update(request.replaced.sessionId, { revokedAt: request.replaced.audit.at });
      this.audit.push(request.replaced.audit);
    }
    this.sessions.set(request.sessionKey, { session: request.session, refreshTokenCiphertext: request.refreshTokenCiphertext });
    this.audit.push(request.audit);
  }

  async findByKey(sessionKey: string): Promise<StoredSession | undefined> {
    return this.sessions.get(sessionKey);
  }

  async touch(sessionId: Uuid, lastSeenAt: Date): Promise<void> {
    if (this.conflictOnTouch) throw new SessionConflictError();
    this.touches += 1;
    this.update(sessionId, { lastSeenAt });
  }

  async claimRefresh(sessionId: Uuid, now: Date, until: Date): Promise<boolean> {
    if (this.conflictOnClaim) throw new SessionConflictError();
    const { session } = this.byId(sessionId);
    if (session.refreshingUntil !== null && session.refreshingUntil.getTime() > now.getTime()) return false;
    this.update(sessionId, { refreshingUntil: until });
    return true;
  }

  async completeRefresh(
    sessionId: Uuid,
    claim: Date,
    result: { role: Role; roleConfirmedAt: Date; refreshTokenCiphertext?: string },
  ): Promise<boolean> {
    if (this.conflictsOnCompleteRefresh > 0) {
      this.conflictsOnCompleteRefresh -= 1;
      throw new SessionConflictError();
    }
    if (!this.holdsClaim(sessionId, claim)) return false;
    this.update(sessionId, { role: result.role, roleConfirmedAt: result.roleConfirmedAt, refreshingUntil: null }, result.refreshTokenCiphertext);
    return true;
  }

  async revoke(sessionId: Uuid, audit: AuditEntry, claim?: Date): Promise<boolean> {
    this.revokeCalls += 1;
    if (this.conflictsOnRevoke > 0) {
      this.conflictsOnRevoke -= 1;
      throw new SessionConflictError();
    }
    if (claim !== undefined && !this.holdsClaim(sessionId, claim)) return false;
    this.update(sessionId, { revokedAt: audit.at });
    this.audit.push(audit);
    return true;
  }

  /** True while the session's refresh claim is still the given one. */
  private holdsClaim(sessionId: Uuid, claim: Date): boolean {
    return this.byId(sessionId).session.refreshingUntil?.getTime() === claim.getTime();
  }

  async deleteEnded(now: Date, idleSince: Date): Promise<number> {
    let deleted = 0;
    for (const [key, { session }] of this.sessions) {
      const ended = session.revokedAt !== null || session.expiresAt <= now || session.lastSeenAt <= idleSince;
      if (ended && this.sessions.delete(key)) deleted += 1;
    }
    return deleted;
  }

  /** The stored session with this ID. */
  byId(sessionId: Uuid): StoredSession {
    for (const stored of this.sessions.values()) if (stored.session.id === sessionId) return stored;
    throw new Error(`no session ${sessionId}`);
  }

  private update(sessionId: Uuid, changes: Partial<Session>, refreshTokenCiphertext?: string): void {
    for (const [key, stored] of this.sessions) {
      if (stored.session.id !== sessionId) continue;
      this.sessions.set(key, {
        session: { ...stored.session, ...changes },
        refreshTokenCiphertext: refreshTokenCiphertext ?? stored.refreshTokenCiphertext,
      });
    }
  }
}
