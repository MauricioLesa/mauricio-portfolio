import type { IdentityProvider, RefreshedTokens, SignInTokens } from '../../application/ports/identity-provider.js';
import type { SecretBox } from '../../application/ports/secret-box.js';
import type { SessionStore, StoredSession } from '../../application/ports/session-store.js';
import type { TokenVerifier, VerifiedAccessToken, VerifiedIdToken } from '../../application/ports/token-verifier.js';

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

  async refresh(): Promise<RefreshedTokens> {
    throw new NotConfiguredError('identity_provider');
  }

  async revoke(): Promise<void> {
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

  async findByKey(): Promise<StoredSession | undefined> {
    throw new NotConfiguredError('session_store');
  }

  async touch(): Promise<void> {
    throw new NotConfiguredError('session_store');
  }

  async claimRefresh(): Promise<boolean> {
    throw new NotConfiguredError('session_store');
  }

  async completeRefresh(): Promise<boolean> {
    throw new NotConfiguredError('session_store');
  }

  async revoke(): Promise<boolean> {
    throw new NotConfiguredError('session_store');
  }

  async deleteEnded(): Promise<number> {
    throw new NotConfiguredError('session_store');
  }
}

/** SecretBox with no key. */
export class NotConfiguredSecretBox implements SecretBox {
  async encrypt(): Promise<string> {
    throw new NotConfiguredError('secret_box');
  }

  async decrypt(): Promise<string> {
    throw new NotConfiguredError('secret_box');
  }
}
