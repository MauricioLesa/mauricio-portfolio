import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { IdentityProvider, RefreshedTokens, SignInTokens } from '../../../application/ports/identity-provider.js';

/** Where Cognito's managed login lives and how this app is registered there. */
export interface CognitoClientSettings {
  /** The managed login domain, e.g. `https://example.auth.us-east-2.amazoncognito.com`. */
  readonly domain: string;
  readonly clientId: string;
  readonly redirectUri: string;
}

/** The fetch signature the adapter needs, so tests can answer without a network. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 5_000;

const tokenResponse = z.object({ access_token: z.string().min(1), id_token: z.string().min(1), refresh_token: z.string().min(1) });
const refreshResponse = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional() });

/** IdentityProvider over Cognito's OAuth endpoints with `fetch`: a public client with PKCE S256 and no secret (FR-022, FR-023). */
export class CognitoIdentityProvider implements IdentityProvider {
  constructor(
    private readonly settings: CognitoClientSettings,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  authorizationUrl(request: { state: string; nonce: string; codeVerifier: string }): string {
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: this.settings.clientId,
      redirect_uri: this.settings.redirectUri,
      scope: 'openid email',
      state: request.state,
      nonce: request.nonce,
      code_challenge: createHash('sha256').update(request.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    return `${this.settings.domain}/oauth2/authorize?${query}`;
  }

  async exchangeCode(request: { code: string; codeVerifier: string }): Promise<SignInTokens> {
    const body = await this.post('/oauth2/token', {
      grant_type: 'authorization_code',
      client_id: this.settings.clientId,
      code: request.code,
      redirect_uri: this.settings.redirectUri,
      code_verifier: request.codeVerifier,
    });
    const tokens = tokenResponse.parse(body);
    return { accessToken: tokens.access_token, idToken: tokens.id_token, refreshToken: tokens.refresh_token };
  }

  async refresh(refreshToken: string): Promise<RefreshedTokens> {
    const body = await this.post('/oauth2/token', { grant_type: 'refresh_token', client_id: this.settings.clientId, refresh_token: refreshToken });
    const tokens = refreshResponse.parse(body);
    return tokens.refresh_token === undefined ? { accessToken: tokens.access_token } : { accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.post('/oauth2/revoke', { token: refreshToken, client_id: this.settings.clientId });
  }

  /** Posts a form; any non-2xx answer becomes an error naming only the endpoint and status, never the body. */
  private async post(path: string, form: Record<string, string>): Promise<unknown> {
    const response = await this.fetchFn(`${this.settings.domain}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`cognito_${path.slice(8)}_${response.status}`);
    const text = await response.text();
    if (text === '') return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // The parser's message would quote the body.
      throw new Error(`cognito_${path.slice(8)}_invalid_body`);
    }
  }
}
