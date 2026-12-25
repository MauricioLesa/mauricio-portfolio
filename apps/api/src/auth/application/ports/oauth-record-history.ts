/** Injection token for the OAuthRecordHistory port. */
export const OAUTH_RECORD_HISTORY = Symbol('OAuthRecordHistory');

/** The OAuth server's stored records, as cleanup sees them. */
export interface OAuthRecordHistory {
  /**
   * Deletes records whose lifetime ended at or before `now`, at most one batch per call. Never a record without a
   * lifetime or one still live; a consumed record stays until it expires, because reuse detection reads it.
   */
  deleteExpired(now: Date): Promise<number>;
}
