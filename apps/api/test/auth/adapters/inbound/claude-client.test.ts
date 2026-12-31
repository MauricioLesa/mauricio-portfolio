import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE, CODEX, startAppSignIn } from '../../../fakes/app-sign-in.js';
import { SITE_ORIGIN } from '../../../fakes/test-app.js';

let signIn: Awaited<ReturnType<typeof startAppSignIn>>;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  signIn = await startAppSignIn();
}, 60_000);

afterAll(() => signIn.app.app.close());

const APPROVAL_PAGE = `${SITE_ORIGIN}/admin/connect/`;

describe('the pre-registered Claude client', () => {
  it('accepts only its exact redirect address', async () => {
    const browser = await signIn.adminBrowser();
    expect(await signIn.signInLocation(browser, 'kanban:read', CLAUDE)).toMatch(new RegExp(`^${APPROVAL_PAGE}`));
    for (const redirectUri of ['https://claude.ai/api/mcp/auth_callback/', 'https://evil.example/api/mcp/auth_callback', 'https://claude.ai/other']) {
      const response = await browser.send(
        `/api/auth/oauth/auth?${new URLSearchParams({ client_id: CLAUDE.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'kanban:read', resource: `${SITE_ORIGIN}/api/mcp/workspace`, code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256' })}`,
      );
      expect(response.status, redirectUri).toBe(400);
      expect(response.headers.get('location'), redirectUri).toBeNull();
      expect(((await response.json()) as { error: string }).error, redirectUri).toBe('invalid_redirect_uri');
    }
  });

  it('gets a token after an approval, and is sent to the approval page again on its next sign-in', async () => {
    const browser = await signIn.adminBrowser();
    const landed = await signIn.answer(browser, await signIn.startSignIn(browser, 'kanban:read', CLAUDE), 'approve', ['kanban:read']);
    expect(landed.origin + landed.pathname).toBe(CLAUDE.redirectUri);
    expect((await signIn.exchange(landed, CLAUDE)).access_token).toEqual(expect.any(String));

    expect(await signIn.signInLocation(browser, 'kanban:read', CLAUDE)).toMatch(new RegExp(`^${APPROVAL_PAGE}`));
    expect(await signIn.signInLocation(browser, 'kanban:read', CODEX)).toMatch(new RegExp(`^${APPROVAL_PAGE}`));
  });
});
