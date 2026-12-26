import type { default as Provider } from 'oidc-provider';
import type { AppToken, AppTokens } from '../../application/ports/app-tokens.js';

/** AppTokens over oidc-provider's own models, so the API reads tokens exactly as the OAuth server wrote them. */
export class OidcAppTokens implements AppTokens {
  constructor(private readonly provider: Provider) {}

  async find(token: string): Promise<AppToken | undefined> {
    // find returns undefined for an unknown, malformed or expired token.
    const found = await this.provider.AccessToken.find(token);
    if (found?.grantId === undefined) return undefined;
    return { grantId: found.grantId, audience: typeof found.aud === 'string' ? found.aud : undefined, scopes: (found.scope ?? '').split(' ').filter(Boolean) };
  }

  async revokeGrant(grantId: string): Promise<void> {
    const { AccessToken, RefreshToken, AuthorizationCode, Grant } = this.provider;
    await Promise.all([AccessToken.revokeByGrantId(grantId), RefreshToken.revokeByGrantId(grantId), AuthorizationCode.revokeByGrantId(grantId)]);
    await Grant.adapter.destroy(grantId);
  }
}
