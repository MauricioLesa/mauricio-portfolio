import type { IdentityProvider, SignInTokens } from '../../src/auth/application/ports/identity-provider.js';

/** A Cognito stand-in: each code works once, and each call is recorded. */
export class FakeIdentityProvider implements IdentityProvider {
  readonly exchanged: string[] = [];
  /** The PKCE verifier each authorize URL and each code exchange received. */
  readonly verifiersSeen: { authorize: string[]; exchange: string[] } = { authorize: [], exchange: [] };
  tokensForCode: SignInTokens = { accessToken: 'access-admin', idToken: 'id-admin' };

  authorizationUrl(request: { state: string; nonce: string; codeVerifier: string }): string {
    this.verifiersSeen.authorize.push(request.codeVerifier);
    return `https://auth.example/oauth2/authorize?state=${request.state}&nonce=${request.nonce}&challenge-of=${request.codeVerifier}`;
  }

  logoutUrl(): string {
    return 'https://auth.example/logout?client_id=client&logout_uri=https%3A%2F%2Fsite.example%2Fadmin%2Fsigned-out';
  }

  async exchangeCode(request: { code: string; codeVerifier: string }): Promise<SignInTokens> {
    this.verifiersSeen.exchange.push(request.codeVerifier);
    if (this.exchanged.includes(request.code)) throw new Error('invalid_grant');
    this.exchanged.push(request.code);
    return this.tokensForCode;
  }
}
