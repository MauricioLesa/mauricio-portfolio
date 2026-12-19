import { describe, expect, it } from 'vitest';
import { CognitoIdentityProvider } from '../../../../src/auth/adapters/outbound/cognito/cognito-identity-provider.js';

const SETTINGS = { domain: 'https://login.example.auth.us-east-2.amazoncognito.com', clientId: 'client123', redirectUri: 'https://site.example/api/auth/callback', logoutUri: 'https://site.example/admin/signed-out' };

/** A provider whose fetch records each request and answers with the given status and body. */
function providerAnswering(status: number, body: unknown) {
  const requests: Array<{ url: string; init: RequestInit; form: URLSearchParams }> = [];
  const provider = new CognitoIdentityProvider(SETTINGS, async (url, init) => {
    requests.push({ url, init, form: new URLSearchParams(String(init.body)) });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  return { provider, requests };
}

describe('CognitoIdentityProvider', () => {
  it('builds the authorize URL with PKCE S256 (RFC 7636 example), state, nonce and the openid email scope', () => {
    const { provider } = providerAnswering(200, {});
    const url = new URL(provider.authorizationUrl({ state: 's1', nonce: 'n1', codeVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk' }));
    expect(`${url.origin}${url.pathname}`).toBe(`${SETTINGS.domain}/oauth2/authorize`);
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({
      response_type: 'code',
      client_id: 'client123',
      redirect_uri: SETTINGS.redirectUri,
      scope: 'openid email',
      state: 's1',
      nonce: 'n1',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
    });
  });

  it('builds the logout URL that ends the managed login session and returns to the signed-out page', () => {
    const url = new URL(providerAnswering(200, {}).provider.logoutUrl());
    expect(`${url.origin}${url.pathname}`).toBe(`${SETTINGS.domain}/logout`);
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({ client_id: 'client123', logout_uri: SETTINGS.logoutUri });
  });

  it('exchanges the code with the verifier and no client secret, refusing redirects', async () => {
    const { provider, requests } = providerAnswering(200, { access_token: 'a', id_token: 'i', refresh_token: 'r', token_type: 'Bearer' });
    expect(await provider.exchangeCode({ code: 'c1', codeVerifier: 'v1' })).toStrictEqual({ accessToken: 'a', idToken: 'i' });
    const [request] = requests;
    expect(request!.url).toBe(`${SETTINGS.domain}/oauth2/token`);
    expect(request!.init.redirect).toBe('error');
    expect(Object.fromEntries(request!.form)).toStrictEqual({
      grant_type: 'authorization_code',
      client_id: 'client123',
      code: 'c1',
      redirect_uri: SETTINGS.redirectUri,
      code_verifier: 'v1',
    });
  });

  it('fails with only the endpoint and status, never the response body', async () => {
    const { provider } = providerAnswering(400, { error: 'invalid_grant', error_description: 'secret detail' });
    await expect(provider.exchangeCode({ code: 'c', codeVerifier: 'v' })).rejects.toThrow(/^cognito_token_400$/);
  });

  it('fails without quoting a 200 body that is not JSON', async () => {
    const { provider } = providerAnswering(200, '<html>secret page</html>');
    await expect(provider.exchangeCode({ code: 'c', codeVerifier: 'v' })).rejects.toThrow(/^cognito_token_invalid_body$/);
  });

  it('rejects a token response without an ID token', async () => {
    const { provider } = providerAnswering(200, { access_token: 'a', refresh_token: 'r' });
    await expect(provider.exchangeCode({ code: 'c', codeVerifier: 'v' })).rejects.toThrow();
  });
});
