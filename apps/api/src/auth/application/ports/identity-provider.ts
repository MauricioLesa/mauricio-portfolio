/** Injection token for the IdentityProvider port. */
export const IDENTITY_PROVIDER = Symbol('IdentityProvider');

/** The tokens the sign-in needs from the code exchange; they are verified, then discarded, never stored. */
export interface SignInTokens {
  readonly accessToken: string;
  readonly idToken: string;
}

/** The OAuth provider (Cognito). Every method rejects on failure. */
export interface IdentityProvider {
  /** The authorize URL with PKCE S256 derived from the verifier, `state` and `nonce`. */
  authorizationUrl(request: { state: string; nonce: string; codeVerifier: string }): string;
  exchangeCode(request: { code: string; codeVerifier: string }): Promise<SignInTokens>;
  /** The provider's logout URL: it ends the provider's own sign-in session, then returns to the signed-out page. */
  logoutUrl(): string;
}
