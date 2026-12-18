/** Injection token for the IdentityProvider port. */
export const IDENTITY_PROVIDER = Symbol('IdentityProvider');

/** Tokens returned by the code exchange; they never leave the use case. */
export interface SignInTokens {
  readonly accessToken: string;
  readonly idToken: string;
  readonly refreshToken: string;
}

/** Tokens returned by a refresh; Cognito may rotate the refresh token. */
export interface RefreshedTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
}

/** The OAuth provider (Cognito). Every method rejects on failure. */
export interface IdentityProvider {
  /** The authorize URL with PKCE S256 derived from the verifier, `state` and `nonce`. */
  authorizationUrl(request: { state: string; nonce: string; codeVerifier: string }): string;
  exchangeCode(request: { code: string; codeVerifier: string }): Promise<SignInTokens>;
  refresh(refreshToken: string): Promise<RefreshedTokens>;
  revoke(refreshToken: string): Promise<void>;
}
