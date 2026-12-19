import type { Clock } from '../../shared/application/ports/clock.js';
import { auditEntry } from '../domain/audit-entry.js';
import { sessionState } from '../domain/session.js';
import { withConflictRetry } from './conflict-retry.js';
import type { SessionStore } from './ports/session-store.js';

/** Ends a session: revokes it with its audit row (FR-025). */
export class SignOut {
  constructor(
    private readonly sessions: SessionStore,
    private readonly clock: Clock,
  ) {}

  /** Returns whether an active session was signed out. */
  async execute(request: { sessionKey: string }): Promise<boolean> {
    const now = this.clock.now();
    const session = await this.sessions.findByKey(request.sessionKey);
    if (session === undefined || sessionState(session, now) !== 'active') return false;
    return withConflictRetry(() => this.sessions.revoke(session.id, auditEntry('sign_out', session, 'ok', now)));
  }
}
