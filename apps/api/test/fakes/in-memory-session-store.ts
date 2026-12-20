import type { Uuid } from '../../src/shared/domain/ids.js';
import type { AuditEntry } from '../../src/auth/domain/audit-entry.js';
import type { Session } from '../../src/auth/domain/session.js';
import { SessionConflictError, type SessionStore } from '../../src/auth/application/ports/session-store.js';

/** A SessionStore in memory with the same rules as the real one, plus switches to fail on purpose. */
export class InMemorySessionStore implements SessionStore {
  /** Sessions by session key. */
  readonly sessions = new Map<string, Session>();
  readonly audit: AuditEntry[] = [];
  touches = 0;
  failCreate = false;
  conflictOnTouch = false;
  /** How many of the next create calls fail with a conflict. */
  conflictsOnCreate = 0;
  /** How many of the next revoke calls fail with a conflict. */
  conflictsOnRevoke = 0;
  createCalls = 0;
  revokeCalls = 0;

  async create(request: { session: Session; sessionKey: string; audit: AuditEntry; replaced?: { sessionId: Uuid; audit: AuditEntry } }): Promise<void> {
    this.createCalls += 1;
    if (this.failCreate) throw new Error('database_unavailable');
    if (this.conflictsOnCreate > 0) {
      this.conflictsOnCreate -= 1;
      throw new SessionConflictError();
    }
    if (request.replaced !== undefined && this.find(request.replaced.sessionId)?.revokedAt === null) {
      this.update(request.replaced.sessionId, { revokedAt: request.replaced.audit.at });
      this.audit.push(request.replaced.audit);
    }
    this.sessions.set(request.sessionKey, request.session);
    this.audit.push(request.audit);
  }

  async findByKey(sessionKey: string): Promise<Session | undefined> {
    return this.sessions.get(sessionKey);
  }

  async touch(sessionId: Uuid, lastSeenAt: Date): Promise<void> {
    if (this.conflictOnTouch) throw new SessionConflictError();
    this.touches += 1;
    this.update(sessionId, { lastSeenAt });
  }

  async revoke(sessionId: Uuid, audit: AuditEntry): Promise<boolean> {
    this.revokeCalls += 1;
    if (this.conflictsOnRevoke > 0) {
      this.conflictsOnRevoke -= 1;
      throw new SessionConflictError();
    }
    if (this.find(sessionId)?.revokedAt !== null) return false;
    this.update(sessionId, { revokedAt: audit.at });
    this.audit.push(audit);
    return true;
  }

  async deleteEnded(now: Date, idleSince: Date): Promise<number> {
    let deleted = 0;
    for (const [key, session] of this.sessions) {
      const ended = session.revokedAt !== null || session.expiresAt <= now || session.lastSeenAt <= idleSince;
      if (ended && this.sessions.delete(key)) deleted += 1;
    }
    return deleted;
  }

  /** The stored session with this ID, if it still exists (cleanup may have deleted it). */
  find(sessionId: Uuid): Session | undefined {
    for (const session of this.sessions.values()) if (session.id === sessionId) return session;
    return undefined;
  }

  private update(sessionId: Uuid, changes: Partial<Session>): void {
    for (const [key, session] of this.sessions) if (session.id === sessionId) this.sessions.set(key, { ...session, ...changes });
  }
}
