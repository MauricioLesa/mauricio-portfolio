import { describe, expect, it } from 'vitest';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';

describe('auditEntry', () => {
  it("records the action and its outcome against the session's user, at the given time", () => {
    const at = new Date('2026-12-16T10:00:00.000Z');
    const sessionId = '00000000-0000-4000-8000-000000000001' as Uuid;
    expect(auditEntry('refresh_failed', { id: sessionId, userSub: 'sub-1' }, 'role_lost', at)).toStrictEqual({
      action: 'refresh_failed',
      actor: 'sub-1',
      sessionId,
      outcome: 'role_lost',
      at,
    });
  });
});
