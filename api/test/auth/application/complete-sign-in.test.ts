import { describe, expect, it } from 'vitest';
import type { SignInRequest } from '../../../src/auth/application/start-sign-in.js';
import { authFixture } from '../../fakes/auth-fixture.js';

/** A fixture with a sign-in started, and a callback that uses it. */
function started() {
  const fixture = authFixture();
  const { signIn } = fixture.startSignIn.execute({ returnTo: '/admin/jobs' });
  fixture.tokenVerifier.issueAdminIdToken(signIn.nonce);
  const callback = (overrides: Partial<{ signIn: SignInRequest | undefined; code: string | undefined; state: string | undefined; previousSessionKey: string | undefined }> = {}) =>
    fixture.completeSignIn.execute({ signIn, code: 'code-1', state: signIn.state, previousSessionKey: undefined, ...overrides });
  return { ...fixture, signIn, callback };
}

describe('CompleteSignIn', () => {
  it('creates an admin session, stores the refresh token sealed to it, audits, and returns the validated return path', async () => {
    const { callback, sessions } = started();
    const result = await callback();
    expect(result).toMatchObject({ ok: true, returnTo: '/admin/jobs' });
    if (!result.ok) return;
    const stored = sessions.sessions.get(result.sessionKey);
    expect(stored?.session).toMatchObject({ userSub: 'user-1', role: 'admin', email: 'admin@example.com', csrfToken: result.csrfToken });
    expect(stored?.refreshTokenCiphertext).toBe(`sealed(${stored?.session.id}):refresh-1`);
    expect(sessions.audit).toMatchObject([{ action: 'sign_in', outcome: 'ok', actor: 'user-1', sessionId: stored?.session.id }]);
  });

  it.each([
    ['no sign-in cookie', { signIn: undefined }, 'missing_sign_in'],
    ['a different state', { state: 'forged' }, 'state_mismatch'],
    ['no state', { state: undefined }, 'state_mismatch'],
    ['no code', { code: undefined }, 'missing_code'],
  ] as const)('refuses %s without writing anything', async (_case, overrides, reason) => {
    const { callback, sessions, identityProvider } = started();
    expect(await callback(overrides)).toStrictEqual({ ok: false, reason });
    expect(sessions.sessions.size).toBe(0);
    expect(identityProvider.exchanged).toHaveLength(0);
  });

  it('refuses a sign-in started 10 minutes ago, or dated in the future', async () => {
    const { callback, clock, signIn } = started();
    clock.advanceMinutes(10);
    expect(await callback()).toStrictEqual({ ok: false, reason: 'expired_sign_in' });
    const future = { ...signIn, issuedAt: new Date(clock.now().getTime() + 1) };
    expect(await callback({ signIn: future })).toStrictEqual({ ok: false, reason: 'expired_sign_in' });
  });

  it('sends the PKCE verifier from the sign-in cookie with the code', async () => {
    const { callback, identityProvider, signIn } = started();
    await callback();
    expect(identityProvider.verifiersSeen.exchange).toStrictEqual([signIn.codeVerifier]);
  });

  it('reports an encryption failure apart from a store failure', async () => {
    const { callback, secretBox, sessions } = started();
    secretBox.failEncrypt = true;
    expect(await callback()).toStrictEqual({ ok: false, reason: 'encrypt_failed' });
    expect(sessions.sessions.size).toBe(0);
  });

  it('refuses a replayed code', async () => {
    const { callback, sessions } = started();
    await callback();
    expect(await callback()).toStrictEqual({ ok: false, reason: 'code_exchange_failed' });
    expect(sessions.sessions.size).toBe(1);
  });

  it('refuses tokens that fail verification, including a wrong nonce', async () => {
    const { callback, identityProvider, tokenVerifier } = started();
    identityProvider.tokensForCode = { accessToken: 'forged', idToken: 'id-admin', refreshToken: 'r' };
    expect(await callback({ code: 'code-a' })).toStrictEqual({ ok: false, reason: 'invalid_token' });
    identityProvider.tokensForCode = { accessToken: 'access-admin', idToken: 'id-admin', refreshToken: 'r' };
    tokenVerifier.issueAdminIdToken('nonce-of-another-sign-in');
    expect(await callback({ code: 'code-b' })).toStrictEqual({ ok: false, reason: 'invalid_token' });
  });

  it('refuses access and ID tokens of different users', async () => {
    const { callback, identityProvider } = started();
    identityProvider.tokensForCode = { accessToken: 'access-other-user', idToken: 'id-admin', refreshToken: 'r' };
    expect(await callback()).toStrictEqual({ ok: false, reason: 'subject_mismatch' });
  });

  it('refuses a user outside the admin group', async () => {
    const { callback, identityProvider, sessions } = started();
    identityProvider.tokensForCode = { accessToken: 'access-reader', idToken: 'id-admin', refreshToken: 'r' };
    expect(await callback()).toStrictEqual({ ok: false, reason: 'not_admin' });
    expect(sessions.sessions.size).toBe(0);
  });

  it('reports a store failure instead of throwing, without retrying it', async () => {
    const { callback, sessions } = started();
    sessions.failCreate = true;
    expect(await callback()).toStrictEqual({ ok: false, reason: 'store_failed' });
    expect(sessions.createCalls).toBe(1);
  });

  it('retries the session write after a conflict (FR-054), and gives up after three', async () => {
    const once = started();
    once.sessions.conflictsOnCreate = 1;
    expect(await once.callback()).toMatchObject({ ok: true });
    expect(once.sessions.createCalls).toBe(2);
    expect(once.sessions.sessions.size).toBe(1);
    expect(once.sessions.audit.filter((entry) => entry.action === 'sign_in')).toHaveLength(1);
    const always = started();
    always.sessions.conflictsOnCreate = 3;
    expect(await always.callback()).toStrictEqual({ ok: false, reason: 'store_failed' });
    expect(always.sessions.createCalls).toBe(3);
  });

  it('validates the return path again, in case the cookie was altered', async () => {
    const { callback, signIn } = started();
    const result = await callback({ signIn: { ...signIn, returnTo: 'https://evil.example' } });
    expect(result).toMatchObject({ ok: true, returnTo: '/admin' });
  });

  it('issues a new session key each time and revokes the session it replaces', async () => {
    const { signInAdmin, sessions, authenticateRequest } = authFixture();
    const first = await signInAdmin();
    const second = await signInAdmin(first);
    expect(second).not.toBe(first);
    expect(sessions.audit).toMatchObject([{ action: 'sign_in' }, { action: 'session_revoked', outcome: 'replaced' }, { action: 'sign_in' }]);
    expect(await authenticateRequest.execute({ sessionKey: first, requires: 'placeholder:read' })).toMatchObject({ ok: false, reason: 'revoked' });
  });

  it('revokes the replaced session\'s refresh token at the provider', async () => {
    const { signInAdmin, identityProvider } = authFixture();
    const first = await signInAdmin();
    identityProvider.tokensForCode = { ...identityProvider.tokensForCode, refreshToken: 'refresh-2' };
    await signInAdmin(first);
    expect(identityProvider.revoked).toStrictEqual(['refresh-1']);
  });

  it('calls no provider revoke when there is no previous session, or it was already revoked', async () => {
    const { signInAdmin, identityProvider, signOut } = authFixture();
    const first = await signInAdmin();
    expect(identityProvider.revoked).toHaveLength(0);
    await signOut.execute({ sessionKey: first });
    identityProvider.revoked.length = 0;
    await signInAdmin(first);
    expect(identityProvider.revoked).toHaveLength(0);
  });

  it('still signs in, and reports it, when the provider revoke fails', async () => {
    const { signInAdmin, identityProvider, completeSignIn, startSignIn, tokenVerifier } = authFixture();
    const first = await signInAdmin();
    identityProvider.revokeFails = true;
    const { signIn } = startSignIn.execute({ returnTo: '/admin' });
    tokenVerifier.issueAdminIdToken(signIn.nonce);
    const result = await completeSignIn.execute({ signIn, code: 'code-next', state: signIn.state, previousSessionKey: first });
    expect(result).toMatchObject({ ok: true, replacedProviderRevoked: false });
  });

  it('never returns a provider token', async () => {
    const { callback } = started();
    const text = JSON.stringify(await callback());
    for (const token of ['access-admin', 'id-admin', 'refresh-1']) expect(text).not.toContain(token);
  });
});
