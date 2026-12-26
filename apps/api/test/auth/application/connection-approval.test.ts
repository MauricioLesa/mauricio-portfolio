import { describe, expect, it } from 'vitest';
import { ConnectionApproval } from '../../../src/auth/application/connection-approval.js';
import type { ApprovalRequest, ApprovalRequests } from '../../../src/auth/application/ports/approval-requests.js';
import type { ConnectionStore } from '../../../src/auth/application/ports/connection-store.js';
import { UNKNOWN_LOCATION } from '../../../src/auth/domain/client-location.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';
import { FakeClock } from '../../fakes/fake-clock.js';
import { FakeRandomSource } from '../../fakes/fake-random-source.js';
import { InMemoryConnectionStore } from '../../fakes/in-memory-connection-store.js';

const REQUEST: ApprovalRequest = {
  id: 'uid-1',
  clientId: 'codex',
  clientName: 'Codex',
  redirectUri: 'http://127.0.0.1:53121/callback',
  requestedScopes: ['kanban:read', 'kanban:write'],
  answered: false,
};
const ANSWER = { id: 'uid-1', exchange: { request: {}, response: {} }, session: { id: 'session-1' as Uuid, userSub: 'admin-sub' }, location: UNKNOWN_LOCATION };

/** Approval requests that record each call in order. */
function recordingRequests(calls: string[]): ApprovalRequests {
  return {
    find: async () => REQUEST,
    grant: async () => (calls.push('grant'), 'grant-1'),
    approve: async () => (calls.push('approve'), 'https://site.example/api/auth/oauth/auth/uid-1'),
    refuse: async () => (calls.push('refuse'), 'https://site.example/api/auth/oauth/auth/uid-1'),
  };
}

/** A connection store that records each call, or fails every write. */
function store(calls: string[], fails = false): ConnectionStore {
  const write = async (name: string) => {
    if (fails) throw new Error('connection_store_create_failed');
    calls.push(name);
  };
  return Object.assign(new InMemoryConnectionStore(), { create: () => write('create'), recordRefusal: () => write('recordRefusal') });
}

const approval = (calls: string[], fails = false) => new ConnectionApproval(recordingRequests(calls), store(calls, fails), new FakeRandomSource(), new FakeClock());

describe('ConnectionApproval', () => {
  it('saves the grant, then the connection, and only then hands the grant to the app', async () => {
    const calls: string[] = [];
    expect(await approval(calls).approve(ANSWER, ['kanban:read'])).toMatchObject({ ok: true });
    expect(calls).toStrictEqual(['grant', 'create', 'approve']);
  });

  it('never hands the grant to the app when the connection cannot be saved', async () => {
    const calls: string[] = [];
    await expect(approval(calls, true).approve(ANSWER, ['kanban:read'])).rejects.toThrow();
    expect(calls).toStrictEqual(['grant']);
  });

  it('writes the refusal before telling the app, and tells it nothing when the write fails', async () => {
    const calls: string[] = [];
    await approval(calls).refuse(ANSWER);
    expect(calls).toStrictEqual(['recordRefusal', 'refuse']);
    const failed: string[] = [];
    await expect(approval(failed, true).refuse(ANSWER)).rejects.toThrow();
    expect(failed).toStrictEqual([]);
  });
});
