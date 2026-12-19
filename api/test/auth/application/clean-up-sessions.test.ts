import { describe, expect, it } from 'vitest';
import { SessionConflictError } from '../../../src/auth/application/ports/session-store.js';
import { authFixture } from '../../fakes/auth-fixture.js';

const DAY_MINUTES = 24 * 60;

describe('CleanUpSessions', () => {
  it('keeps ended sessions and their audit rows for 30 days, and never deletes an active session', async () => {
    const { signInAdmin, signOut, cleanUpSessions, clock, sessions } = authFixture();
    const ended = await signInAdmin();
    await signOut.execute({ sessionKey: ended });

    clock.advanceMinutes(30 * DAY_MINUTES - 1);
    const active = await signInAdmin();
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: true, sessions: 0, auditEntries: 0 });

    clock.advanceMinutes(60);
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: true, sessions: 1, auditEntries: 2 });
    expect([...sessions.sessions.keys()]).toStrictEqual([active]);
    expect(sessions.audit.map((entry) => entry.action)).toStrictEqual(['sign_in']);
  });

  it('runs at most once an hour', async () => {
    const { cleanUpSessions, clock } = authFixture();
    expect((await cleanUpSessions.execute()).ran).toBe(true);
    clock.advanceMinutes(59);
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: false, reason: 'not_due' });
    clock.advanceMinutes(1);
    expect((await cleanUpSessions.execute()).ran).toBe(true);
  });

  it('starts one run when two requests ask at once', async () => {
    const { cleanUpSessions } = authFixture();
    const [first, second] = await Promise.all([cleanUpSessions.execute(), cleanUpSessions.execute()]);
    expect([first.ran, second]).toStrictEqual([true, { ran: false, reason: 'running' }]);
  });

  it('stops quietly when another instance collides with it, and waits an hour', async () => {
    const { cleanUpSessions, sessions } = authFixture();
    sessions.deleteHistory = async () => {
      throw new SessionConflictError();
    };
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: false, reason: 'conflict' });
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: false, reason: 'not_due' });
  });

  it('tries again five minutes after a failed run, not on every request', async () => {
    const { cleanUpSessions, sessions, clock } = authFixture();
    const deleteHistory = sessions.deleteHistory.bind(sessions);
    sessions.deleteHistory = async () => {
      throw new Error('database_unavailable');
    };
    await expect(cleanUpSessions.execute()).rejects.toThrow();
    sessions.deleteHistory = deleteHistory;
    clock.advanceMinutes(4);
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: false, reason: 'not_due' });
    clock.advanceMinutes(1);
    expect((await cleanUpSessions.execute()).ran).toBe(true);
  });
});
