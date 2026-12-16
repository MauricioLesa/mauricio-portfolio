import { describe, expect, it } from 'vitest';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';

describe('auditEntry', () => {
  it("records the action against the session's user, at the given time", () => {
    const at = new Date('2026-12-16T10:00:00.000Z');
    const sessionId = '00000000-0000-4000-8000-000000000001' as Uuid;
    expect(auditEntry('sign_out', { id: sessionId, userSub: 'sub-1' }, at)).toStrictEqual({
      action: 'sign_out',
      actor: 'sub-1',
      sessionId,
      at,
    });
  });
});
