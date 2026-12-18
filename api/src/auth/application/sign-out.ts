import type { Clock } from '../../shared/application/ports/clock.js';
import { auditEntry } from '../domain/audit-entry.js';
import { sessionState } from '../domain/session.js';
import { withConflictRetry } from './conflict-retry.js';
import type { IdentityProvider } from './ports/identity-provider.js';
import type { SecretBox } from './ports/secret-box.js';
import type { SessionStore } from './ports/session-store.js';

/** The outcome of a sign-out, for the controller's log line. */
export type SignOutResult = { signedOut: false } | { signedOut: true; providerRevoked: boolean };

/** Ends a session: revokes it with its audit row first, then the refresh token at the provider (FR-025). */
export class SignOut {
  constructor(
    private readonly sessions: SessionStore,
    private readonly identityProvider: IdentityProvider,
    private readonly secretBox: SecretBox,
    private readonly clock: Clock,
  ) {}

  async execute(request: { sessionKey: string }): Promise<SignOutResult> {
    const now = this.clock.now();
    const stored = await this.sessions.findByKey(request.sessionKey);
    if (stored === undefined || sessionState(stored.session, now) !== 'active') return { signedOut: false };
    const { session } = stored;
    await withConflictRetry(() => this.sessions.revoke(session.id, auditEntry('sign_out', session, 'ok', now)));
    try {
      await this.identityProvider.revoke(await this.secretBox.decrypt(stored.refreshTokenCiphertext, session.id));
      return { signedOut: true, providerRevoked: true };
    } catch {
      return { signedOut: true, providerRevoked: false };
    }
  }
}
