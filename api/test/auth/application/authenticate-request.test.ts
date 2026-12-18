import { describe, expect, it } from 'vitest';
import type { Permission } from '../../../src/auth/domain/permissions.js';
import { authFixture } from '../../fakes/auth-fixture.js';

const READ: Permission = 'placeholder:read';

describe('AuthenticateRequest', () => {
  it('accepts an active session with the permission', async () => {
    const { signInAdmin, authenticateRequest } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true, session: { role: 'admin' } });
  });

  it('answers 401 for an unknown key', async () => {
    const { authenticateRequest } = authFixture();
    expect(await authenticateRequest.execute({ sessionKey: 'nope', requires: READ })).toStrictEqual({
      ok: false,
      status: 'unauthenticated',
      reason: 'no_session',
    });
  });

  it('accepts any active session when the route asks only for one', async () => {
    const { signInAdmin, authenticateRequest } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await authenticateRequest.execute({ sessionKey, requires: 'any_session' })).toMatchObject({ ok: true });
  });

  it('answers 403 for a wrong CSRF token before refreshing the role or saving last-seen', async () => {
    const { signInAdmin, authenticateRequest, clock, identityProvider, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    clock.advanceMinutes(16);
    const result = await authenticateRequest.execute({ sessionKey, requires: READ, csrfTokenMatches: () => false });
    expect(result).toStrictEqual({ ok: false, status: 'forbidden', reason: 'csrf_mismatch' });
    expect(identityProvider.refreshed).toHaveLength(0);
    expect(sessions.touches).toBe(0);
  });

  it('compares the CSRF token with the session\'s own token', async () => {
    const { signInAdmin, authenticateRequest, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    const compared: string[] = [];
    const result = await authenticateRequest.execute({
      sessionKey,
      requires: READ,
      csrfTokenMatches: (token) => compared.push(token) > 0,
    });
    expect(result).toMatchObject({ ok: true });
    expect(compared).toStrictEqual([(await sessions.findByKey(sessionKey))?.session.csrfToken]);
  });

  it('answers 403 for a permission the role lacks', async () => {
    const { signInAdmin, authenticateRequest } = authFixture();
    const sessionKey = await signInAdmin();
    expect(await authenticateRequest.execute({ sessionKey, requires: 'kanban:delete' as Permission })).toMatchObject({
      ok: false,
      status: 'forbidden',
    });
  });

  it('keeps a session alive through read-only requests, each saving last-seen', async () => {
    const { signInAdmin, authenticateRequest, clock } = authFixture();
    const sessionKey = await signInAdmin();
    clock.advanceMinutes(25);
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
    clock.advanceMinutes(25);
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
  });

  it('answers 401 after 31 minutes idle', async () => {
    const { signInAdmin, authenticateRequest, clock } = authFixture();
    const sessionKey = await signInAdmin();
    clock.advanceMinutes(31);
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ reason: 'idle_expired' });
  });

  it('answers 401 at 8 hours even when used every 10 minutes', async () => {
    const { signInAdmin, authenticateRequest, clock } = authFixture();
    const sessionKey = await signInAdmin();
    for (let minute = 10; minute < 480; minute += 10) {
      clock.advanceMinutes(10);
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
    }
    clock.advanceMinutes(10);
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ reason: 'absolute_expired' });
  });

  it('writes last-seen at most once a minute', async () => {
    const { signInAdmin, authenticateRequest, clock, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    for (let index = 0; index < 5; index += 1) await authenticateRequest.execute({ sessionKey, requires: READ });
    expect(sessions.touches).toBe(0);
    clock.advanceMinutes(1);
    for (let index = 0; index < 5; index += 1) await authenticateRequest.execute({ sessionKey, requires: READ });
    expect(sessions.touches).toBe(1);
  });

  it('ignores a conflict while writing last-seen', async () => {
    const { signInAdmin, authenticateRequest, clock, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    sessions.conflictOnTouch = true;
    clock.advanceMinutes(1);
    expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
  });

  describe('role refresh after 15 minutes', () => {
    it('confirms the role, stores a rotated refresh token and clears the claim', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      identityProvider.refreshResult = { accessToken: 'access-admin', refreshToken: 'refresh-2' };
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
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
        authenticateRequest.execute({ sessionKey, requires: READ }),
        authenticateRequest.execute({ sessionKey, requires: READ }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      release();
      expect(await both).toMatchObject([{ ok: true }, { ok: true }]);
      expect(identityProvider.refreshed).toHaveLength(1);
    });

    it('retries the refresh result after a conflict, so a rotated refresh token is not lost', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      identityProvider.refreshResult = { accessToken: 'access-admin', refreshToken: 'refresh-2' };
      sessions.conflictsOnCompleteRefresh = 2;
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
      const stored = sessions.sessions.get(sessionKey);
      expect(stored?.refreshTokenCiphertext).toBe(`sealed(${stored?.session.id}):refresh-2`);
    });

    it('lets a late refresher neither overwrite nor revoke after another took over its expired claim', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      clock.advanceMinutes(15);
      let release = () => {};
      identityProvider.refreshGate = new Promise((resolve) => (release = resolve));
      identityProvider.refreshResult = new Error('invalid_grant');
      const slow = authenticateRequest.execute({ sessionKey, requires: READ });
      await new Promise((resolve) => setTimeout(resolve, 0));
      clock.advanceMinutes(1);
      identityProvider.refreshGate = Promise.resolve();
      identityProvider.refreshResult = { accessToken: 'access-admin' };
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
      identityProvider.refreshResult = new Error('invalid_grant');
      release();
      expect(await slow).toMatchObject({ ok: true });
      expect(identityProvider.refreshed).toHaveLength(2);
      expect(sessions.sessions.get(sessionKey)?.session.revokedAt).toBeNull();
    });

    it('carries on with the current role on a conflict', async () => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      sessions.conflictOnClaim = true;
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ ok: true });
      expect(identityProvider.refreshed).toHaveLength(0);
    });

    it.each([
      ['the provider refuses the refresh', { refresh: new Error('invalid_grant') }],
      ['the user left the admin group', { refresh: { accessToken: 'access-reader' } }],
      ['the new token is for another user', { refresh: { accessToken: 'access-other-user' } }],
      ['the new token fails verification', { refresh: { accessToken: 'forged' } }],
      ['the stored refresh token belongs to another session', { refresh: { accessToken: 'access-admin' }, swapCiphertext: true }],
    ])('revokes the session and audits when %s', async (_case, { refresh, swapCiphertext }: { refresh: Error | { accessToken: string }; swapCiphertext?: boolean }) => {
      const { signInAdmin, authenticateRequest, clock, sessions, identityProvider } = authFixture();
      const sessionKey = await signInAdmin();
      if (swapCiphertext) {
        const stored = sessions.sessions.get(sessionKey)!;
        sessions.sessions.set(sessionKey, { ...stored, refreshTokenCiphertext: 'sealed(another-session):refresh-1' });
      }
      identityProvider.refreshResult = refresh;
      clock.advanceMinutes(15);
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ reason: 'refresh_failed' });
      expect(sessions.audit.at(-1)).toMatchObject({ action: 'refresh_failed', outcome: 'role_not_confirmed' });
      expect(await authenticateRequest.execute({ sessionKey, requires: READ })).toMatchObject({ reason: 'revoked' });
    });
  });
});
