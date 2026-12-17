import { describe, expect, it } from 'vitest';
import { auditEntry } from '../../../src/auth/domain/audit-entry.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';

describe('auditEntry', () => {
  it("records the action and its outcome against the session's user, at the given time", () => {
    const at = new Date('2026-12-16T10:00:00.000Z');
    const sessionId = '00000000-0000-4000-8000-000000000001' as Uuid;
    expect(auditEntry('refresh_failed', { id: sessionId, userSub: 'sub-1' }, 'role_not_confirmed', at)).toStrictEqual({
      action: 'refresh_failed',
      actor: 'sub-1',
      sessionId,
      outcome: 'role_not_confirmed',
      at,
    });
  });

  it('takes only the outcomes the audit log knows (checked by the type check)', () => {
    const session = { id: '00000000-0000-4000-8000-000000000001' as Uuid, userSub: 'sub-1' };
    const at = new Date('2026-12-16T10:00:00.000Z');
    // @ts-expect-error: `npm run typecheck` fails if an outcome outside AuditOutcome is ever accepted.
    expect(auditEntry('sign_out', session, 'unknown_reason', at).outcome).toBe('unknown_reason');
  });
});
