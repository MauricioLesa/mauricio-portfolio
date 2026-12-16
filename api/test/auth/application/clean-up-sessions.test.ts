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
});
