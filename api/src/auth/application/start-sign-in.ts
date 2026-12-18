import { toBase64Url } from '../../shared/domain/encoding.js';
import type { Clock } from '../../shared/application/ports/clock.js';
import type { RandomSource } from '../../shared/application/ports/random-source.js';
import { safeReturnTo } from '../domain/return-to.js';
import type { IdentityProvider } from './ports/identity-provider.js';

/** The one-time values of a sign-in in progress, kept in the `__Host-signin` cookie (research R8). */
export interface SignInRequest {
  readonly state: string;
  readonly codeVerifier: string;
  readonly nonce: string;
  readonly returnTo: string;
  readonly issuedAt: Date;
}

/** Bytes of randomness in `state`, `nonce` and the PKCE verifier, written as unpadded base64url. */
export const RANDOM_VALUE_BYTES = 32;

/** Length of `state`, `nonce` and the PKCE verifier: 32 bytes in base64url without padding. */
export const RANDOM_VALUE_LENGTH = Math.ceil((RANDOM_VALUE_BYTES * 4) / 3);

/** Starts a sign-in: fresh state, nonce and PKCE verifier, and the provider URL. Writes nothing (FR-023). */
export class StartSignIn {
  constructor(
    private readonly identityProvider: IdentityProvider,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  execute(request: { returnTo: unknown }): { redirectUrl: string; signIn: SignInRequest } {
    const signIn: SignInRequest = {
      state: this.randomValue(),
      codeVerifier: this.randomValue(),
      nonce: this.randomValue(),
      returnTo: safeReturnTo(request.returnTo),
      issuedAt: this.clock.now(),
    };
    const redirectUrl = this.identityProvider.authorizationUrl({
      state: signIn.state,
      nonce: signIn.nonce,
      codeVerifier: signIn.codeVerifier,
    });
    return { redirectUrl, signIn };
  }

  private randomValue(): string {
    return toBase64Url(this.random.bytes(RANDOM_VALUE_BYTES));
  }
}
