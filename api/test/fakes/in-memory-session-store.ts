import type { Uuid } from '../../src/shared/domain/ids.js';
import { auditEntry, type AuditEntry } from '../../src/auth/domain/audit-entry.js';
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

  async create(request: {
    session: Session;
    sessionKey: string;
    refreshTokenCiphertext: string;
    audit: AuditEntry;
    replacedSessionKey?: string;
  }): Promise<void> {
    if (this.failCreate) throw new Error('database_unavailable');
    const replaced = request.replacedSessionKey === undefined ? undefined : this.sessions.get(request.replacedSessionKey);
    if (replaced !== undefined && replaced.session.revokedAt === null) {
      this.update(replaced.session.id, { revokedAt: request.session.createdAt });
      this.audit.push(auditEntry('session_revoked', replaced.session, 'replaced', request.session.createdAt));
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
    result: { role: Role; roleConfirmedAt: Date; refreshTokenCiphertext?: string },
  ): Promise<void> {
    this.update(sessionId, { role: result.role, roleConfirmedAt: result.roleConfirmedAt, refreshingUntil: null }, result.refreshTokenCiphertext);
  }

  async revoke(sessionId: Uuid, audit: AuditEntry): Promise<void> {
    this.update(sessionId, { revokedAt: audit.at });
    this.audit.push(audit);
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
