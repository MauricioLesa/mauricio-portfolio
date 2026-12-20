import { toBase64Url } from '../../shared/domain/encoding.js';
import type { Clock } from '../../shared/application/ports/clock.js';
import type { RandomSource } from '../../shared/application/ports/random-source.js';
import { auditEntry } from '../domain/audit-entry.js';
import { type ClientLocation, UNKNOWN_LOCATION } from '../domain/client-location.js';
import { roleFromGroups } from '../domain/permissions.js';
import { safeReturnTo } from '../domain/return-to.js';
import { newSession } from '../domain/session.js';
import { withConflictRetry } from './conflict-retry.js';
import type { IdentityProvider, SignInTokens } from './ports/identity-provider.js';
import type { SessionStore } from './ports/session-store.js';
import type { TokenVerifier } from './ports/token-verifier.js';
import type { SignInRequest } from './start-sign-in.js';

/** A started sign-in must finish within this time (research R8). */
export const SIGN_IN_LIFETIME_MS = 10 * 60_000;

/** Bytes of randomness in the session key and the CSRF token. */
const SECRET_BYTES = 32;

/** Why a sign-in was refused; logged by the controller, never shown to the user. */
export type SignInFailure =
  | 'missing_sign_in'
  | 'expired_sign_in'
  | 'state_mismatch'
  | 'missing_code'
  | 'code_exchange_failed'
  | 'invalid_token'
  | 'subject_mismatch'
  | 'not_admin'
  | 'store_failed';

/** The outcome of a callback: the new session's secrets and where to go, or why it failed. */
export type SignInResult =
  | { ok: true; sessionKey: string; csrfToken: string; expiresAt: Date; returnTo: string }
  | { ok: false; reason: SignInFailure };

/**
 * Finishes a sign-in at the callback: checks the sign-in cookie, exchanges the code, verifies the tokens and creates a session.
 * The tokens are discarded afterwards; the session keeps the role read at sign-in (FR-023 to FR-027).
 */
export class CompleteSignIn {
  constructor(
    private readonly identityProvider: IdentityProvider,
    private readonly tokenVerifier: TokenVerifier,
    private readonly sessions: SessionStore,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  async execute(request: {
    signIn: SignInRequest | undefined;
    code: string | undefined;
    state: string | undefined;
    previousSessionKey: string | undefined;
    /** Where the callback request came from; stored on the session and its audit rows. */
    location?: ClientLocation;
  }): Promise<SignInResult> {
    const { signIn } = request;
    const location = request.location ?? UNKNOWN_LOCATION;
    const now = this.clock.now();
    if (signIn === undefined) return failure('missing_sign_in');
    const age = now.getTime() - signIn.issuedAt.getTime();
    if (age < 0 || age >= SIGN_IN_LIFETIME_MS) return failure('expired_sign_in');
    if (request.state === undefined || request.state !== signIn.state) return failure('state_mismatch');
    if (!request.code) return failure('missing_code');

    let tokens: SignInTokens;
    try {
      tokens = await this.identityProvider.exchangeCode({ code: request.code, codeVerifier: signIn.codeVerifier });
    } catch {
      return failure('code_exchange_failed');
    }

    let identity: { sub: string; email: string; groups: readonly string[] };
    try {
      const access = await this.tokenVerifier.verifyAccessToken(tokens.accessToken);
      const id = await this.tokenVerifier.verifyIdToken(tokens.idToken, signIn.nonce);
      if (access.sub !== id.sub) return failure('subject_mismatch');
      identity = { sub: id.sub, email: id.email, groups: access.groups };
    } catch {
      return failure('invalid_token');
    }
    const role = roleFromGroups(identity.groups);
    if (role === undefined) return failure('not_admin');

    const session = newSession(
      { id: this.random.uuid(), userSub: identity.sub, role, email: identity.email, csrfToken: this.secret(), location },
      now,
    );
    const sessionKey = this.secret();
    try {
      const replaced = request.previousSessionKey === undefined ? undefined : await this.sessions.findByKey(request.previousSessionKey);
      await withConflictRetry(() => this.sessions.create({
        session,
        sessionKey,
        audit: auditEntry('sign_in', session, 'ok', now, location),
        ...(replaced === undefined || replaced.revokedAt !== null
          ? {}
          : { replaced: { sessionId: replaced.id, audit: auditEntry('session_revoked', replaced, 'replaced', now, location) } }),
      }));
    } catch {
      return failure('store_failed');
    }
    return { ok: true, sessionKey, csrfToken: session.csrfToken, expiresAt: session.expiresAt, returnTo: safeReturnTo(signIn.returnTo) };
  }

  private secret(): string {
    return toBase64Url(this.random.bytes(SECRET_BYTES));
  }
}

function failure(reason: SignInFailure): SignInResult {
  return { ok: false, reason };
}
