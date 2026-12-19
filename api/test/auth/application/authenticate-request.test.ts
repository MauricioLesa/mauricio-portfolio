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

  it('answers 403 for a wrong CSRF token before saving last-seen', async () => {
    const { signInAdmin, authenticateRequest, clock, sessions } = authFixture();
    const sessionKey = await signInAdmin();
    clock.advanceMinutes(16);
    const result = await authenticateRequest.execute({ sessionKey, requires: READ, csrfTokenMatches: () => false });
    expect(result).toStrictEqual({ ok: false, status: 'forbidden', reason: 'csrf_mismatch' });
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
    expect(compared).toStrictEqual([(await sessions.findByKey(sessionKey))?.csrfToken]);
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
});
