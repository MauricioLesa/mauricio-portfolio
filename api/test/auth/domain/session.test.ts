import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE_LIFETIME_MS,
  IDLE_TIMEOUT_MS,
  isActivityWriteDue,
  isRefreshClaimFree,
  isRoleConfirmationDue,
  newSession,
  refreshClaimExpiry,
  sessionState,
  type Session,
} from '../../../src/auth/domain/session.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';

const START = new Date('2026-12-16T10:00:00.000Z');
const minutes = (count: number) => new Date(START.getTime() + count * 60_000);

function session(overrides: Partial<Session> = {}): Session {
  const fresh = newSession(
    { id: '00000000-0000-4000-8000-000000000001' as Uuid, userSub: 'sub-1', role: 'admin', email: 'a@example.com', csrfToken: 'csrf' },
    START,
  );
  return { ...fresh, ...overrides };
}

describe('newSession', () => {
  it('starts active, confirmed and seen now, ending after the absolute lifetime', () => {
    const created = session();
    expect(created.expiresAt.getTime() - START.getTime()).toBe(ABSOLUTE_LIFETIME_MS);
    expect(created.lastSeenAt).toStrictEqual(START);
    expect(created.roleConfirmedAt).toStrictEqual(START);
    expect(created.revokedAt).toBeNull();
    expect(sessionState(created, START)).toBe('active');
  });
});

describe('sessionState', () => {
  it('stays active one millisecond before the idle limit and expires at it', () => {
    const justBefore = new Date(START.getTime() + IDLE_TIMEOUT_MS - 1);
    expect(sessionState(session(), justBefore)).toBe('active');
    expect(sessionState(session(), minutes(30))).toBe('idle_expired');
  });

  it('stays active just before 8 hours and ends at 8 hours, even when used a minute ago', () => {
    expect(sessionState(session({ lastSeenAt: minutes(479) }), minutes(479.99))).toBe('active');
    expect(sessionState(session({ lastSeenAt: minutes(479) }), minutes(480))).toBe('absolute_expired');
  });

  it('reports revoked before any expiry', () => {
    expect(sessionState(session({ revokedAt: minutes(1) }), minutes(600))).toBe('revoked');
  });
});

describe('isRoleConfirmationDue', () => {
  it('is due from 15 minutes after the last confirmation', () => {
    expect(isRoleConfirmationDue(session(), minutes(14.99))).toBe(false);
    expect(isRoleConfirmationDue(session(), minutes(15))).toBe(true);
  });
});

describe('isActivityWriteDue', () => {
  it('writes last-seen at most once a minute', () => {
    expect(isActivityWriteDue(session(), minutes(0.99))).toBe(false);
    expect(isActivityWriteDue(session(), minutes(1))).toBe(true);
  });
});

describe('refresh claim', () => {
  it('is free when nobody holds it or the holder ran out of time', () => {
    expect(isRefreshClaimFree(session(), START)).toBe(true);
    const claimed = session({ refreshingUntil: refreshClaimExpiry(START) });
    expect(isRefreshClaimFree(claimed, new Date(START.getTime() + 29_999))).toBe(false);
    expect(isRefreshClaimFree(claimed, new Date(START.getTime() + 30_000))).toBe(true);
  });
});
