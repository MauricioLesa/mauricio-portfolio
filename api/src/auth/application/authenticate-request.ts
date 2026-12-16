import type { Clock } from '../../shared/application/ports/clock.js';
import { auditEntry } from '../domain/audit-entry.js';
import { can, roleFromGroups, type Permission } from '../domain/permissions.js';
import {
  isActivityWriteDue,
  isRefreshClaimFree,
  isRoleConfirmationDue,
  refreshClaimExpiry,
  sessionState,
  type Session,
  type SessionState,
} from '../domain/session.js';
import type { IdentityProvider } from './ports/identity-provider.js';
import type { SecretBox } from './ports/secret-box.js';
import { SessionConflictError, type SessionStore, type StoredSession } from './ports/session-store.js';
import type { TokenVerifier } from './ports/token-verifier.js';

/** Why a request was refused: `unauthenticated` answers 401, `forbidden` 403. */
export type AuthenticationFailure =
  | { ok: false; status: 'unauthenticated'; reason: 'no_session' | Exclude<SessionState, 'active'> | 'refresh_failed' }
  | { ok: false; status: 'forbidden'; reason: 'missing_permission' };

/** The outcome of checking a browser request's session and the route's permission. */
export type AuthenticationResult = { ok: true; session: Session } | AuthenticationFailure;

/** Checks a session cookie for a route: session rules, the 15-minute role refresh with one refresher, then the permission (FR-025 to FR-027, FR-033). */
export class AuthenticateRequest {
  constructor(
    private readonly sessions: SessionStore,
    private readonly identityProvider: IdentityProvider,
    private readonly tokenVerifier: TokenVerifier,
    private readonly secretBox: SecretBox,
    private readonly clock: Clock,
  ) {}

  async execute(request: { sessionKey: string; permission: Permission }): Promise<AuthenticationResult> {
    const now = this.clock.now();
    const stored = await this.sessions.findByKey(request.sessionKey);
    if (stored === undefined) return { ok: false, status: 'unauthenticated', reason: 'no_session' };
    const state = sessionState(stored.session, now);
    if (state !== 'active') return { ok: false, status: 'unauthenticated', reason: state };

    let session = stored.session;
    if (isRoleConfirmationDue(session, now) && isRefreshClaimFree(session, now)) {
      const refreshed = await this.refreshRole(stored, now);
      if (refreshed === 'revoked') return { ok: false, status: 'unauthenticated', reason: 'refresh_failed' };
      session = refreshed;
    }
    if (isActivityWriteDue(session, now)) await this.recordActivity(session, now);
    if (!can(session.role, request.permission)) return { ok: false, status: 'forbidden', reason: 'missing_permission' };
    return { ok: true, session };
  }

  /** Confirms the role with the provider if this request wins the claim; a loser or a conflict keeps the current role (research R7). */
  private async refreshRole(stored: StoredSession, now: Date): Promise<Session | 'revoked'> {
    const { session } = stored;
    let won: boolean;
    try {
      won = await this.sessions.claimRefresh(session.id, now, refreshClaimExpiry(now));
    } catch (error) {
      if (error instanceof SessionConflictError) return session;
      throw error;
    }
    if (!won) return session;

    let role: Session['role'] | undefined;
    let rotatedRefreshToken: string | undefined;
    try {
      const refreshToken = await this.secretBox.decrypt(stored.refreshTokenCiphertext, session.id);
      const tokens = await this.identityProvider.refresh(refreshToken);
      const access = await this.tokenVerifier.verifyAccessToken(tokens.accessToken);
      role = access.sub === session.userSub ? roleFromGroups(access.groups) : undefined;
      rotatedRefreshToken = tokens.refreshToken;
    } catch {
      role = undefined;
    }
    if (role === undefined) {
      await this.sessions.revoke(session.id, auditEntry('refresh_failed', session, 'role_not_confirmed', now));
      return 'revoked';
    }

    try {
      await this.sessions.completeRefresh(session.id, {
        role,
        roleConfirmedAt: now,
        ...(rotatedRefreshToken === undefined
          ? {}
          : { refreshTokenCiphertext: await this.secretBox.encrypt(rotatedRefreshToken, session.id) }),
      });
    } catch (error) {
      if (error instanceof SessionConflictError) return session;
      throw error;
    }
    return { ...session, role, roleConfirmedAt: now, refreshingUntil: null };
  }

  /** Writes last-seen; a concurrent write already moved it, so a conflict is ignored. */
  private async recordActivity(session: Session, now: Date): Promise<void> {
    try {
      await this.sessions.touch(session.id, now);
    } catch (error) {
      if (!(error instanceof SessionConflictError)) throw error;
    }
  }
}
