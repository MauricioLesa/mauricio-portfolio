import { describe, expect, it } from 'vitest';
import { authFixture } from '../../fakes/auth-fixture.js';

describe('SignOut', () => {
  it('revokes the session, audits, and revokes the refresh token at the provider once', async () => {
    const { signInAdmin, signOut, authenticateRequest, identityProvider, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await signOut.execute({ sessionKey })).toStrictEqual({ signedOut: true, providerRevoked: true });
    expect(identityProvider.revoked).toStrictEqual(['refresh-1']);
    expect(sessions.audit.at(-1)).toMatchObject({ action: 'sign_out', outcome: 'ok' });
    expect(await authenticateRequest.execute({ sessionKey, requires: 'placeholder:read' })).toMatchObject({ reason: 'revoked' });
  });

  it('keeps the session revoked when the provider revoke fails, and reports it', async () => {
    const { signInAdmin, signOut, authenticateRequest, identityProvider } = authFixture();
    const sessionKey = await signInAdmin();
    identityProvider.revokeFails = true;
    expect(await signOut.execute({ sessionKey })).toStrictEqual({ signedOut: true, providerRevoked: false });
    expect(await authenticateRequest.execute({ sessionKey, requires: 'placeholder:read' })).toMatchObject({ ok: false });
  });

  it('retries the revoke after a conflict (FR-054) and signs out once', async () => {
    const { signInAdmin, signOut, authenticateRequest, identityProvider, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    sessions.conflictsOnRevoke = 1;
    expect(await signOut.execute({ sessionKey })).toStrictEqual({ signedOut: true, providerRevoked: true });
    expect(sessions.revokeCalls).toBe(2);
    expect(sessions.audit.filter((entry) => entry.action === 'sign_out')).toHaveLength(1);
    expect(identityProvider.revoked).toHaveLength(1);
    expect(await authenticateRequest.execute({ sessionKey, requires: 'placeholder:read' })).toMatchObject({ reason: 'revoked' });
  });

  it('does nothing for an unknown or already ended session', async () => {
    const { signInAdmin, signOut, identityProvider } = authFixture();
    const sessionKey = await signInAdmin();
    await signOut.execute({ sessionKey });
    expect(await signOut.execute({ sessionKey })).toStrictEqual({ signedOut: false });
    expect(await signOut.execute({ sessionKey: 'nope' })).toStrictEqual({ signedOut: false });
    expect(identityProvider.revoked).toHaveLength(1);
  });
});
