import type { Clock } from '../../shared/application/ports/clock.js';
import { auditEntry } from '../domain/audit-entry.js';
import { can, roleFromGroups, type Permission, type Role } from '../domain/permissions.js';
import {
  isLastSeenSaveDue,
  isRefreshClaimFree,
  isRoleConfirmationDue,
  refreshClaimExpiry,
  sessionState,
  type Session,
  type SessionState,
} from '../domain/session.js';
import { withConflictRetry } from './conflict-retry.js';
import type { IdentityProvider } from './ports/identity-provider.js';
import type { SecretBox } from './ports/secret-box.js';
import { SessionConflictError, type SessionStore, type StoredSession } from './ports/session-store.js';
import type { TokenVerifier } from './ports/token-verifier.js';

/** Why a request was refused: `unauthenticated` answers 401, `forbidden` 403. */
export type AuthenticationFailure =
  | { ok: false; status: 'unauthenticated'; reason: 'no_session' | Exclude<SessionState, 'active'> | 'refresh_failed' }
  | { ok: false; status: 'forbidden'; reason: 'csrf_mismatch' | 'missing_permission' };

/** The outcome of checking a browser request's session and the route's permission. */
export type AuthenticationResult = { ok: true; session: Session } | AuthenticationFailure;

/** What a route requires: a permission, or explicitly any active session (only `GET /api/auth/session`). */
export type RouteRequirement = Permission | 'any_session';

/**
 * Checks a session cookie: session rules, the CSRF token on writes, the 15-minute role refresh with one refresher,
 * then the route's requirement (FR-025 to FR-027, FR-033, FR-036).
 */
export class AuthenticateRequest {
  constructor(
    private readonly sessions: SessionStore,
    private readonly identityProvider: IdentityProvider,
    private readonly tokenVerifier: TokenVerifier,
    private readonly secretBox: SecretBox,
    private readonly clock: Clock,
  ) {}

  /** For writes, `csrfTokenMatches` checks the request's token against the session's, before any refresh or last-seen write. */
  async execute(request: {
    sessionKey: string;
    requires: RouteRequirement;
    csrfTokenMatches?: (sessionCsrfToken: string) => boolean;
  }): Promise<AuthenticationResult> {
    const now = this.clock.now();
    const stored = await this.sessions.findByKey(request.sessionKey);
    if (stored === undefined) return { ok: false, status: 'unauthenticated', reason: 'no_session' };
    const state = sessionState(stored.session, now);
    if (state !== 'active') return { ok: false, status: 'unauthenticated', reason: state };
    if (request.csrfTokenMatches !== undefined && !request.csrfTokenMatches(stored.session.csrfToken)) {
      return { ok: false, status: 'forbidden', reason: 'csrf_mismatch' };
    }

    let session = stored.session;
    if (isRoleConfirmationDue(session, now) && isRefreshClaimFree(session, now)) {
      const refreshed = await this.refreshRole(stored, now);
      if (refreshed === 'revoked') return { ok: false, status: 'unauthenticated', reason: 'refresh_failed' };
      session = refreshed;
    }
    if (isLastSeenSaveDue(session, now)) await this.saveLastSeen(session, now);
    if (request.requires !== 'any_session' && !can(session.role, request.requires)) {
      return { ok: false, status: 'forbidden', reason: 'missing_permission' };
    }
    return { ok: true, session };
  }

  /**
   * Confirms the role with the provider if this request wins the claim. A loser, a conflict on the claim,
   * or a refresher that lost its claim while waiting keeps the current role (research R7).
   */
  private async refreshRole(stored: StoredSession, now: Date): Promise<Session | 'revoked'> {
    const { session } = stored;
    const claim = refreshClaimExpiry(now);
    let won: boolean;
    try {
      won = await this.sessions.claimRefresh(session.id, now, claim);
    } catch (error) {
      if (error instanceof SessionConflictError) return session;
      throw error;
    }
    if (!won) return session;

    const confirmed = await this.confirmRole(stored);
    if (confirmed === undefined) {
      const audit = auditEntry('refresh_failed', session, 'role_not_confirmed', now);
      const revoked = await withConflictRetry(() => this.sessions.revoke(session.id, audit, claim));
      return revoked ? 'revoked' : session;
    }

    const refreshTokenCiphertext =
      confirmed.rotatedRefreshToken === undefined ? undefined : await this.secretBox.encrypt(confirmed.rotatedRefreshToken, session.id);
    const result = { role: confirmed.role, roleConfirmedAt: now, ...(refreshTokenCiphertext === undefined ? {} : { refreshTokenCiphertext }) };
    // A lost rotated refresh token would revoke a valid session at the next refresh, so conflicts are retried.
    const stillClaimed = await withConflictRetry(() => this.sessions.completeRefresh(session.id, claim, result));
    return stillClaimed ? { ...session, role: confirmed.role, roleConfirmedAt: now, refreshingUntil: null } : session;
  }

  /** The role the provider confirms now, and any rotated refresh token; undefined when the role can't be confirmed. */
  private async confirmRole(stored: StoredSession): Promise<{ role: Role; rotatedRefreshToken?: string } | undefined> {
    try {
      const refreshToken = await this.secretBox.decrypt(stored.refreshTokenCiphertext, stored.session.id);
      const tokens = await this.identityProvider.refresh(refreshToken);
      const access = await this.tokenVerifier.verifyAccessToken(tokens.accessToken);
      const role = access.sub === stored.session.userSub ? roleFromGroups(access.groups) : undefined;
      if (role === undefined) return undefined;
      return tokens.refreshToken === undefined ? { role } : { role, rotatedRefreshToken: tokens.refreshToken };
    } catch {
      return undefined;
    }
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
