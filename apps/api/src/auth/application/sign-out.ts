import type { Clock } from '../../shared/application/ports/clock.js';
import { auditEntry } from '../domain/audit-entry.js';
import { type ClientLocation, UNKNOWN_LOCATION } from '../domain/client-location.js';
import { sessionState } from '../domain/session.js';
import { withConflictRetry } from './conflict-retry.js';
import type { IdentityProvider } from './ports/identity-provider.js';
import type { SessionStore } from './ports/session-store.js';

/** Ends a session: revokes it with its audit row (FR-025), and gives the provider's logout URL. */
export class SignOut {
  constructor(
    private readonly sessions: SessionStore,
    private readonly clock: Clock,
    private readonly identity: IdentityProvider,
  ) {}

  /** Returns whether an active session was signed out, and where the browser ends the provider's session. */
  async execute(request: { sessionKey: string; location?: ClientLocation }): Promise<{ signedOut: boolean; logoutUrl: string }> {
    // Read first: if the provider fails, the session stays live and the cookies stay consistent with it.
    const logoutUrl = this.identity.logoutUrl();
    return { signedOut: await this.revoke(request.sessionKey, request.location ?? UNKNOWN_LOCATION), logoutUrl };
  }

  private async revoke(sessionKey: string, location: ClientLocation): Promise<boolean> {
    const now = this.clock.now();
    const session = await this.sessions.findByKey(sessionKey);
    if (session === undefined || sessionState(session, now) !== 'active') return false;
    return withConflictRetry(() => this.sessions.revoke(session.id, auditEntry('sign_out', session, 'ok', now, location)));
  }
}
