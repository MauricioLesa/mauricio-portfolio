import { describe, expect, it } from 'vitest';
import type { Permission } from '../../../src/auth/domain/permissions.js';
import { authFixture } from '../../fakes/auth-fixture.js';

const READ: Permission = 'placeholder:read';

describe('AuthenticateRequest', () => {
  it('accepts an active session with the permission', async () => {
    const { signInAdmin, authenticateRequest } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ ok: true, session: { role: 'admin' } });
  });

  it('answers 401 for an unknown key', async () => {
    const { authenticateRequest } = authFixture();
    expect(await authenticateRequest.execute({ sessionKey: 'nope', permission: READ })).toStrictEqual({
      ok: false,
      status: 'unauthenticated',
      reason: 'no_session',
    });
  });

  it('answers 403 for a permission the role lacks', async () => {
    const { signInAdmin, authenticateRequest } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await authenticateRequest.execute({ sessionKey, permission: 'kanban:delete' as Permission })).toMatchObject({
      ok: false,
      status: 'forbidden',
    });
  });

  it('answers 401 after 31 minutes idle', async () => {
    const { signInAdmin, authenticateRequest, clock } = authFixture();
    const sessionKey = await signInAdmin();
    clock.advanceMinutes(31);
    expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ reason: 'idle_expired' });
  });

  it('answers 401 at 8 hours even when used every 10 minutes', async () => {
    const { signInAdmin, authenticateRequest, clock } = authFixture();
    const sessionKey = await signInAdmin();
    for (let minute = 10; minute < 480; minute += 10) {
      clock.advanceMinutes(10);
      expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ ok: true });
    }
    clock.advanceMinutes(10);
    expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ reason: 'absolute_expired' });
  });

  it('writes last-seen at most once a minute', async () => {
    const { signInAdmin, authenticateRequest, clock, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    for (let index = 0; index < 5; index += 1) await authenticateRequest.execute({ sessionKey, permission: READ });
    expect(sessions.touches).toBe(0);
    clock.advanceMinutes(1);
    for (let index = 0; index < 5; index += 1) await authenticateRequest.execute({ sessionKey, permission: READ });
    expect(sessions.touches).toBe(1);
  });

  it('ignores a conflict while writing last-seen', async () => {
    const { signInAdmin, authenticateRequest, clock, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    sessions.conflictOnTouch = true;
    clock.advanceMinutes(1);
    expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ ok: true });
  });

  describe('role refresh after 15 minutes', () => {
    it('confirms the role, stores a rotated refresh token and clears the claim', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      identityProvider.refreshResult = { accessToken: 'access-admin', refreshToken: 'refresh-2' };
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ ok: true });
      const stored = sessions.sessions.get(sessionKey);
      expect(identityProvider.refreshed).toStrictEqual(['refresh-1']);
      expect(stored?.refreshTokenCiphertext).toBe(`sealed(${stored?.session.id}):refresh-2`);
      expect(stored?.session).toMatchObject({ roleConfirmedAt: clock.now(), refreshingUntil: null });
    });

    it('calls the provider once for two concurrent requests', async () => {
      const { signInAdmin, authenticateRequest, clock, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      clock.advanceMinutes(15);
      let release = () => {};
      identityProvider.refreshGate = new Promise((resolve) => (release = resolve));
      const both = Promise.all([
        authenticateRequest.execute({ sessionKey, permission: READ }),
        authenticateRequest.execute({ sessionKey, permission: READ }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      release();
      expect(await both).toMatchObject([{ ok: true }, { ok: true }]);
      expect(identityProvider.refreshed).toHaveLength(1);
    });

    it('carries on with the current role on a conflict', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      sessions.conflictOnClaim = true;
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ ok: true });
      expect(identityProvider.refreshed).toHaveLength(0);
    });

    it.each([
      ['the provider refuses the refresh', { refresh: new Error('invalid_grant') }],
      ['the user left the admin group', { refresh: { accessToken: 'access-reader' } }],
      ['the new token is for another user', { refresh: { accessToken: 'access-other-user' } }],
      ['the new token fails verification', { refresh: { accessToken: 'forged' } }],
    ])('revokes the session and audits when %s', async (_case, { refresh }) => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      identityProvider.refreshResult = refresh;
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ reason: 'refresh_failed' });
      expect(sessions.audit.at(-1)).toMatchObject({ action: 'refresh_failed', outcome: 'role_not_confirmed' });
      expect(await authenticateRequest.execute({ sessionKey, permission: READ })).toMatchObject({ reason: 'revoked' });
    });
  });
});
