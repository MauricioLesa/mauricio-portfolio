import { describe, expect, it } from 'vitest';
import { SessionConflictError } from '../../../src/auth/application/ports/session-store.js';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import { newConnection } from '../../../src/auth/domain/connection.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';
import { authFixture } from '../../fakes/auth-fixture.js';

const SESSION_ID = '6f1c2c1e-8a4b-4c55-9d9e-2f6a1b0c3d4e' as Uuid;

const DAY_MINUTES = 24 * 60;

describe('CleanUpSessions', () => {
  it('keeps ended sessions and their audit rows for 30 days, and never deletes an active session', async () => {
    const { signInAdmin, signOut, cleanUpSessions, clock, sessions } = authFixture();
    const ended = await signInAdmin();
    await signOut.execute({ sessionKey: ended });

    clock.advanceMinutes(30 * DAY_MINUTES - 1);
    const active = await signInAdmin();
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: true, sessions: 0, auditEntries: 0, connections: 0, oauthRecords: 0 });

    clock.advanceMinutes(60);
    expect(await cleanUpSessions.execute()).toStrictEqual({ ran: true, sessions: 1, auditEntries: 2, connections: 0, oauthRecords: 0 });
    expect([...sessions.sessions.keys()]).toStrictEqual([active]);
    expect(sessions.audit.map((entry) => entry.action)).toStrictEqual(['sign_in']);
  });

  it('deletes a connection 30 days after it ended, never an active one, and asks for expired OAuth records as of now', async () => {
    const { cleanUpSessions, clock, connections, oauthRecordHistory } = authFixture();
    const approved = (id: string) => newConnection({ id: id as Uuid, clientId: 'codex', clientName: 'Codex', userSub: 'admin-sub', permissions: ['kanban:read'] }, clock.now());
    const audit = auditEntry('connection_approved', { id: SESSION_ID, userSub: 'admin-sub' }, 'ok', clock.now());
    await connections.create({ connection: { ...approved('00000000-0000-4000-8000-000000000001'), revokedAt: clock.now() }, grantId: 'revoked', audit });
    clock.advanceMinutes(30 * DAY_MINUTES - 1);
    await connections.create({ connection: approved('00000000-0000-4000-8000-000000000002'), grantId: 'active', audit });
    expect(await cleanUpSessions.execute()).toMatchObject({ connections: 0 });

    clock.advanceMinutes(60);
    expect(await cleanUpSessions.execute()).toMatchObject({ connections: 1 });
    expect([...connections.connections.keys()]).toStrictEqual(['active']);
    expect(oauthRecordHistory.expiredDeletes.at(-1)).toStrictEqual(clock.now());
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
