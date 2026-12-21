import { createRemoteJWKSet, customFetch, type FetchImplementation, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from 'jose';
import type { TokenVerifier, VerifiedAccessToken, VerifiedIdToken } from '../../../application/ports/token-verifier.js';

/** The user pool and app client a token must come from. */
export interface TokenIssuerSettings {
  /** `https://cognito-idp.<region>.amazonaws.com/<pool id>`. */
  readonly issuer: string;
  readonly clientId: string;
}

/** An unknown `kid` refetches the JWKS at most once a minute (T043). */
const JWKS_REFETCH_COOLDOWN_MS = 60_000;

/** The pool's JWKS from `<issuer>/.well-known/jwks.json`, cached by `kid`; `fetchJwks` lets tests count requests. */
export function cognitoJwks(issuer: string, fetchJwks?: FetchImplementation): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
    cooldownDuration: JWKS_REFETCH_COOLDOWN_MS,
    ...(fetchJwks === undefined ? {} : { [customFetch]: fetchJwks }),
  });
}

/** Allowed clock difference with Cognito (research R7). */
const CLOCK_TOLERANCE_SECONDS = 60;

/** TokenVerifier with `jose`: RS256 only, keys from the pool's JWKS by `kid`, issuer, client, token use and expiry (FR-031, research R7). */
export class JoseTokenVerifier implements TokenVerifier {
  constructor(
    private readonly settings: TokenIssuerSettings,
    private readonly keys: JWTVerifyGetKey = cognitoJwks(settings.issuer),
  ) {}

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    const payload = await this.verify(token);
    if (payload.token_use !== 'access' || payload.client_id !== this.settings.clientId) throw new Error('invalid_access_token');
    const groups = payload['cognito:groups'];
    return { sub: payload.sub!, groups: Array.isArray(groups) ? groups.filter((group): group is string => typeof group === 'string') : [] };
  }

  async verifyIdToken(token: string, expectedNonce: string): Promise<VerifiedIdToken> {
    const payload = await this.verify(token, this.settings.clientId);
    if (payload.token_use !== 'id' || payload.nonce !== expectedNonce || typeof payload.email !== 'string') throw new Error('invalid_id_token');
    return { sub: payload.sub!, email: payload.email };
  }

  private async verify(token: string, audience?: string): Promise<JWTPayload> {
    const { payload } = await jwtVerify(token, this.keys, {
      issuer: this.settings.issuer,
      algorithms: ['RS256'],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ['exp', 'sub', 'token_use'],
      ...(audience === undefined ? {} : { audience }),
    });
    return payload;
  }
}
