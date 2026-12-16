import type { TokenVerifier, VerifiedAccessToken, VerifiedIdToken } from '../../src/auth/application/ports/token-verifier.js';

/** An ID token's claims, including the nonce it was issued for. */
export type IdTokenClaims = VerifiedIdToken & { readonly nonce: string };

/** Accepts only the tokens a test registered; an ID token also needs its nonce to match. */
export class FakeTokenVerifier implements TokenVerifier {
  readonly accessTokens = new Map<string, VerifiedAccessToken>([
    ['access-admin', { sub: 'user-1', groups: ['admin'] }],
    ['access-reader', { sub: 'user-1', groups: ['readers'] }],
    ['access-other-user', { sub: 'user-2', groups: ['admin'] }],
  ]);
  readonly idTokens = new Map<string, IdTokenClaims>();

  /** Registers `id-admin` as issued for this sign-in's nonce, as Cognito would. */
  issueAdminIdToken(nonce: string): void {
    this.idTokens.set('id-admin', { sub: 'user-1', email: 'admin@example.com', nonce });
  }

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    const claims = this.accessTokens.get(token);
    if (claims === undefined) throw new Error('invalid_token');
    return claims;
  }

  async verifyIdToken(token: string, expectedNonce: string): Promise<VerifiedIdToken> {
    const claims = this.idTokens.get(token);
    if (claims === undefined || claims.nonce !== expectedNonce) throw new Error('invalid_token');
    return { sub: claims.sub, email: claims.email };
  }
}
