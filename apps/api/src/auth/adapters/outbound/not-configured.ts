import type { AppToken, AppTokens } from '../../application/ports/app-tokens.js';
import type { ApprovalRequest, ApprovalRequests } from '../../application/ports/approval-requests.js';
import type { ConnectionStore } from '../../application/ports/connection-store.js';
import type { OAuthRecordHistory } from '../../application/ports/oauth-record-history.js';
import type { IdentityProvider, SignInTokens } from '../../application/ports/identity-provider.js';
import type { SessionStore } from '../../application/ports/session-store.js';
import type { TokenVerifier, VerifiedAccessToken, VerifiedIdToken } from '../../application/ports/token-verifier.js';
import type { Connection } from '../../domain/connection.js';
import type { Session } from '../../domain/session.js';

// Stand-ins used when the AWS auth settings are absent (local runs without AWS). The app boots, public
// routes work, and anything needing a real port fails closed with a logged 500, never with access.

/** Thrown by every not-configured port. */
export class NotConfiguredError extends Error {
  constructor(port: string) {
    super(`${port}_not_configured`);
    this.name = 'NotConfiguredError';
  }
}

/** IdentityProvider that refuses everything. */
export class NotConfiguredIdentityProvider implements IdentityProvider {
  authorizationUrl(): string {
    throw new NotConfiguredError('identity_provider');
  }

  async exchangeCode(): Promise<SignInTokens> {
    throw new NotConfiguredError('identity_provider');
  }

  logoutUrl(): string {
    throw new NotConfiguredError('identity_provider');
  }
}

/** TokenVerifier that accepts no token. */
export class NotConfiguredTokenVerifier implements TokenVerifier {
  async verifyAccessToken(): Promise<VerifiedAccessToken> {
    throw new NotConfiguredError('token_verifier');
  }

  async verifyIdToken(): Promise<VerifiedIdToken> {
    throw new NotConfiguredError('token_verifier');
  }
}

/** SessionStore with no database. */
export class NotConfiguredSessionStore implements SessionStore {
  async create(): Promise<void> {
    throw new NotConfiguredError('session_store');
  }

  async findByKey(): Promise<Session | undefined> {
    throw new NotConfiguredError('session_store');
  }

  async touch(): Promise<void> {
    throw new NotConfiguredError('session_store');
  }

  async revoke(): Promise<boolean> {
    throw new NotConfiguredError('session_store');
  }

  /** No database, so no history to delete. */
  async deleteHistory(): Promise<{ sessions: number; auditEntries: number }> {
    return { sessions: 0, auditEntries: 0 };
  }
}

/** ApprovalRequests while the OAuth server is off: there is never a request to answer, so the routes answer 404. */
export class NoApprovalRequests implements ApprovalRequests {
  async find(): Promise<ApprovalRequest | undefined> {
    return undefined;
  }

  async grant(): Promise<string> {
    throw new NotConfiguredError('approval_requests');
  }

  async approve(): Promise<string> {
    throw new NotConfiguredError('approval_requests');
  }

  async refuse(): Promise<string> {
    throw new NotConfiguredError('approval_requests');
  }
}

/** ConnectionStore with no database. */
export class NotConfiguredConnectionStore implements ConnectionStore {
  async create(): Promise<void> {
    throw new NotConfiguredError('connection_store');
  }

  async recordRefusal(): Promise<void> {
    throw new NotConfiguredError('connection_store');
  }

  /** No database, so no connection: every app token is refused. */
  async findByGrantId(): Promise<Connection | undefined> {
    return undefined;
  }

  async touch(): Promise<void> {
    throw new NotConfiguredError('connection_store');
  }

  async list(): Promise<Connection[]> {
    throw new NotConfiguredError('connection_store');
  }

  async revoke(): Promise<{ grantId: string } | undefined> {
    throw new NotConfiguredError('connection_store');
  }

  /** No database, so no history to delete. */
  async deleteHistory(): Promise<number> {
    return 0;
  }
}

/** OAuthRecordHistory while the OAuth server is off: it stored nothing, so nothing is deleted. */
export class NoOAuthRecordHistory implements OAuthRecordHistory {
  async deleteExpired(): Promise<number> {
    return 0;
  }
}

/** AppTokens while the OAuth server is off: no token exists, so every app is refused with 401. */
export class NoAppTokens implements AppTokens {
  async find(): Promise<AppToken | undefined> {
    return undefined;
  }

  async revokeGrant(): Promise<void> {
    throw new NotConfiguredError('app_tokens');
  }
}
