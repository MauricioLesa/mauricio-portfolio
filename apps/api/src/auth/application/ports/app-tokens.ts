/** Injection token for the AppTokens port. */
export const APP_TOKENS = Symbol('AppTokens');

/** What a live access token says about itself: the grant behind it, who it is for, and what it may do. */
export interface AppToken {
  readonly grantId: string;
  readonly audience: string | undefined;
  readonly scopes: readonly string[];
}

/** The OAuth server's tokens, as the API sees them when an app calls it. */
export interface AppTokens {
  /** The access token if it exists and has not expired; anything else is undefined. */
  find(token: string): Promise<AppToken | undefined>;
  /** Deletes the grant and every token issued under it; deleting a grant that is already gone does nothing. */
  revokeGrant(grantId: string): Promise<void>;
}
