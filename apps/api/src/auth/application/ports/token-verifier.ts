/** Injection token for the TokenVerifier port. */
export const TOKEN_VERIFIER = Symbol('TokenVerifier');

/** What a verified access token proves. */
export interface VerifiedAccessToken {
  readonly sub: string;
  readonly groups: readonly string[];
}

/** What a verified ID token proves. */
export interface VerifiedIdToken {
  readonly sub: string;
  readonly email: string;
}

/** Fully verifies Cognito tokens (signature, issuer, client, token use, expiry); rejects any invalid token. */
export interface TokenVerifier {
  verifyAccessToken(token: string): Promise<VerifiedAccessToken>;
  /** Also requires the token's `nonce` to equal the one sent at sign-in. */
  verifyIdToken(token: string, expectedNonce: string): Promise<VerifiedIdToken>;
}
