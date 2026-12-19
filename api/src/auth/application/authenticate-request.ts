import type { Clock } from '../../shared/application/ports/clock.js';
import { can, type Permission } from '../domain/permissions.js';
import { isLastSeenSaveDue, sessionState, type Session, type SessionState } from '../domain/session.js';
import { SessionConflictError, type SessionStore } from './ports/session-store.js';

/** Why a request was refused: `unauthenticated` answers 401, `forbidden` 403. */
export type AuthenticationFailure =
  | { ok: false; status: 'unauthenticated'; reason: 'no_session' | Exclude<SessionState, 'active'> }
  | { ok: false; status: 'forbidden'; reason: 'csrf_mismatch' | 'missing_permission' };

/** The outcome of checking a browser request's session and the route's permission. */
export type AuthenticationResult = { ok: true; session: Session } | AuthenticationFailure;

/** What a route requires: a permission, or explicitly any active session (only `GET /api/auth/session`). */
export type RouteRequirement = Permission | 'any_session';

/** Checks a session cookie: session rules, the CSRF token on writes, last-seen, then the route's requirement (FR-025 to FR-027, FR-033, FR-036). */
export class AuthenticateRequest {
  constructor(
    private readonly sessions: SessionStore,
    private readonly clock: Clock,
  ) {}

  /** For writes, `csrfTokenMatches` checks the request's token against the session's, before the last-seen write. */
  async execute(request: {
    sessionKey: string;
    requires: RouteRequirement;
    csrfTokenMatches?: (sessionCsrfToken: string) => boolean;
  }): Promise<AuthenticationResult> {
    const now = this.clock.now();
    const session = await this.sessions.findByKey(request.sessionKey);
    if (session === undefined) return { ok: false, status: 'unauthenticated', reason: 'no_session' };
    const state = sessionState(session, now);
    if (state !== 'active') return { ok: false, status: 'unauthenticated', reason: state };
    if (request.csrfTokenMatches !== undefined && !request.csrfTokenMatches(session.csrfToken)) {
      return { ok: false, status: 'forbidden', reason: 'csrf_mismatch' };
    }
    if (isLastSeenSaveDue(session, now)) await this.saveLastSeen(session, now);
    if (request.requires !== 'any_session' && !can(session.role, request.requires)) {
      return { ok: false, status: 'forbidden', reason: 'missing_permission' };
    }
    return { ok: true, session };
  }

  /** Saves last-seen; on a conflict another request already moved it, so the conflict is ignored. */
  private async saveLastSeen(session: Session, now: Date): Promise<void> {
    try {
      await this.sessions.touch(session.id, now);
    } catch (error) {
      if (!(error instanceof SessionConflictError)) throw error;
    }
  }
}
