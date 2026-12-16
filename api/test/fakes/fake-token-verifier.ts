import type { TokenVerifier, VerifiedAccessToken, VerifiedIdToken } from '../../src/auth/application/ports/token-verifier.js';

/** Accepts only the tokens a test registered; the ID token also needs the registered nonce. */
export class FakeTokenVerifier implements TokenVerifier {
  readonly accessTokens = new Map<string, VerifiedAccessToken>([
    ['access-admin', { sub: 'user-1', groups: ['admin'] }],
    ['access-reader', { sub: 'user-1', groups: ['readers'] }],
    ['access-other-user', { sub: 'user-2', groups: ['admin'] }],
  ]);
  readonly idTokens = new Map<string, VerifiedIdToken & { nonce?: string }>([['id-admin', { sub: 'user-1', email: 'admin@example.com' }]]);
  /** When set, the ID token must carry this nonce; the sign-in tests set it from the sign-in request. */
  expectedNonce: string | undefined;

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    const claims = this.accessTokens.get(token);
    if (claims === undefined) throw new Error('invalid_token');
    return claims;
  }

  async verifyIdToken(token: string, expectedNonce: string): Promise<VerifiedIdToken> {
    const claims = this.idTokens.get(token);
    if (claims === undefined || (this.expectedNonce !== undefined && expectedNonce !== this.expectedNonce)) {
      throw new Error('invalid_token');
    }
    return { sub: claims.sub, email: claims.email };
  }
}
