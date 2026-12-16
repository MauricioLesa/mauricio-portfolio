import type { IdentityProvider, RefreshedTokens, SignInTokens } from '../../src/auth/application/ports/identity-provider.js';

/** A Cognito stand-in: each code works once, and each call is recorded. */
export class FakeIdentityProvider implements IdentityProvider {
  readonly exchanged: string[] = [];
  /** The PKCE verifier each authorize URL and each code exchange received. */
  readonly verifiersSeen: { authorize: string[]; exchange: string[] } = { authorize: [], exchange: [] };
  readonly refreshed: string[] = [];
  readonly revoked: string[] = [];
  tokensForCode: SignInTokens = { accessToken: 'access-admin', idToken: 'id-admin', refreshToken: 'refresh-1' };
  refreshResult: RefreshedTokens | Error = { accessToken: 'access-admin' };
  revokeFails = false;
  /** Held while a refresh is in flight, so tests can run requests concurrently. */
  refreshGate: Promise<void> = Promise.resolve();

  authorizationUrl(request: { state: string; nonce: string; codeVerifier: string }): string {
    this.verifiersSeen.authorize.push(request.codeVerifier);
    return `https://auth.example/oauth2/authorize?state=${request.state}&nonce=${request.nonce}&challenge-of=${request.codeVerifier}`;
  }

  async exchangeCode(request: { code: string; codeVerifier: string }): Promise<SignInTokens> {
    this.verifiersSeen.exchange.push(request.codeVerifier);
    if (this.exchanged.includes(request.code)) throw new Error('invalid_grant');
    this.exchanged.push(request.code);
    return this.tokensForCode;
  }

  async refresh(refreshToken: string): Promise<RefreshedTokens> {
    this.refreshed.push(refreshToken);
    await this.refreshGate;
    if (this.refreshResult instanceof Error) throw this.refreshResult;
    return this.refreshResult;
  }

  async revoke(refreshToken: string): Promise<void> {
    this.revoked.push(refreshToken);
    if (this.revokeFails) throw new Error('revoke_failed');
  }
}
