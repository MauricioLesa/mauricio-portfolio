import { pinnedParameterValue } from './api-origin';

/**
 * The OAuth server's keys (apps/api/src/config/config.ts): SSM String parameters the owner creates by hand
 * (docs/deploy-api.md), under the API's own prefix, plain String for the same reason as the origin secret.
 */
export const OAUTH_JWKS_PARAM = '/portfolio-api/oauth-jwks';
export const OAUTH_COOKIE_KEYS_PARAM = '/portfolio-api/oauth-cookie-keys';

/** The parameter versions the API reads; both set turn the OAuth server on. */
export interface OAuthKeyVersions {
  readonly jwks: number;
  readonly cookieKeys: number;
}

/** The function's environment for the OAuth server: dynamic references to both keys, or nothing. */
export function oauthKeyEnvironment(versions: OAuthKeyVersions | undefined): Record<string, string> {
  if (versions === undefined) return {};
  return {
    OAUTH_JWKS: pinnedParameterValue(OAUTH_JWKS_PARAM, versions.jwks),
    OAUTH_COOKIE_KEYS: pinnedParameterValue(OAUTH_COOKIE_KEYS_PARAM, versions.cookieKeys),
  };
}
