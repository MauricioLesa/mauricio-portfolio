import { describe, expect, it } from 'vitest';
import { authFixture } from '../../fakes/auth-fixture.js';

describe('CleanUpSessions', () => {
  it('deletes ended sessions, keeps active ones and the audit log, and runs at most once an hour', async () => {
    const { signInAdmin, signOut, cleanUpSessions, clock, sessions } = authFixture();
    const ended = await signInAdmin();
    await signOut.execute({ sessionKey: ended });
    const active = await signInAdmin();
    const auditRows = sessions.audit.length;

    expect(await cleanUpSessions.execute()).toBe(1);
    expect([...sessions.sessions.keys()]).toStrictEqual([active]);
    expect(sessions.audit).toHaveLength(auditRows);

    clock.advanceMinutes(59);
    expect(await cleanUpSessions.execute()).toBeUndefined();
    clock.advanceMinutes(1);
    expect(await cleanUpSessions.execute()).toBe(1);
  });

  it('tries again on the next call after a failed run', async () => {
    const { cleanUpSessions, sessions } = authFixture();
    const deleteEnded = sessions.deleteEnded.bind(sessions);
    sessions.deleteEnded = async () => {
      throw new Error('database_unavailable');
    };
    await expect(cleanUpSessions.execute()).rejects.toThrow();
    sessions.deleteEnded = deleteEnded;
    expect(await cleanUpSessions.execute()).toBe(0);
  });
});
