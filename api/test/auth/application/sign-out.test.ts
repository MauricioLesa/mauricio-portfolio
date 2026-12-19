import { describe, expect, it } from 'vitest';
import { authFixture } from '../../fakes/auth-fixture.js';

describe('SignOut', () => {
  it('revokes the session and audits', async () => {
    const { signInAdmin, signOut, authenticateRequest, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await signOut.execute({ sessionKey })).toBe(true);
    expect(sessions.audit.at(-1)).toMatchObject({ action: 'sign_out', outcome: 'ok' });
    expect(await authenticateRequest.execute({ sessionKey, requires: 'placeholder:read' })).toMatchObject({ reason: 'revoked' });
  });

  it('retries the revoke after a conflict (FR-054) and signs out once', async () => {
    const { signInAdmin, signOut, authenticateRequest, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    sessions.conflictsOnRevoke = 1;
    expect(await signOut.execute({ sessionKey })).toBe(true);
    expect(sessions.revokeCalls).toBe(2);
    expect(sessions.audit.filter((entry) => entry.action === 'sign_out')).toHaveLength(1);
    expect(await authenticateRequest.execute({ sessionKey, requires: 'placeholder:read' })).toMatchObject({ reason: 'revoked' });
  });

  it('does nothing for an unknown or already ended session', async () => {
    const { signInAdmin, signOut, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    await signOut.execute({ sessionKey });
    expect(await signOut.execute({ sessionKey })).toBe(false);
    expect(await signOut.execute({ sessionKey: 'nope' })).toBe(false);
    expect(sessions.revokeCalls).toBe(1);
  });
});
