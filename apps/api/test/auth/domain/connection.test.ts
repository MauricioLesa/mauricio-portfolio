import { describe, expect, it } from 'vitest';
import {
  CONNECTION_ABSOLUTE_LIFETIME_MS,
  CONNECTION_IDLE_TIMEOUT_MS,
  connectionEndsAt,
  connectionHistoryCutoff,
  connectionHolds,
  connectionState,
  isLastUsedSaveDue,
  LAST_USED_SAVE_INTERVAL_MS,
  newConnection,
  type Connection,
} from '../../../src/auth/domain/connection.js';
import type { Uuid } from '../../../src/shared/domain/ids.js';

const START = new Date('2026-12-23T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60_000;
const at = (ms: number) => new Date(START.getTime() + ms);

function connection(overrides: Partial<Connection> = {}): Connection {
  const fresh = newConnection(
    { id: '00000000-0000-4000-8000-000000000001' as Uuid, clientId: 'client-1', clientName: 'Claude Code', userSub: 'sub-1', permissions: ['kanban:read'] },
    START,
  );
  return { ...fresh, ...overrides };
}

describe('connectionState', () => {
  it('stays active until the idle timeout, then ends exactly at 30 days without use', () => {
    expect(connectionState(connection(), at(CONNECTION_IDLE_TIMEOUT_MS - 1))).toBe('active');
    expect(connectionState(connection(), at(CONNECTION_IDLE_TIMEOUT_MS))).toBe('idle_expired');
  });

  it('counts the idle timeout from the last use, not from approval', () => {
    const usedAfterADay = connection({ lastUsedAt: at(DAY_MS) });
    expect(connectionState(usedAfterADay, at(CONNECTION_IDLE_TIMEOUT_MS))).toBe('active');
    expect(connectionState(usedAfterADay, at(DAY_MS + CONNECTION_IDLE_TIMEOUT_MS))).toBe('idle_expired');
  });

  it('ends exactly 90 days after approval, however recently it was used', () => {
    const usedJustBefore = connection({ lastUsedAt: at(CONNECTION_ABSOLUTE_LIFETIME_MS - 1) });
    expect(connectionState(usedJustBefore, at(CONNECTION_ABSOLUTE_LIFETIME_MS - 1))).toBe('active');
    expect(connectionState(usedJustBefore, at(CONNECTION_ABSOLUTE_LIFETIME_MS))).toBe('absolute_expired');
  });

  it('reports revocation first, then the absolute end, then idleness', () => {
    const late = at(CONNECTION_ABSOLUTE_LIFETIME_MS);
    expect(connectionState(connection({ revokedAt: START }), START)).toBe('revoked');
    expect(connectionState(connection({ revokedAt: START }), late)).toBe('revoked');
    expect(connectionState(connection(), late)).toBe('absolute_expired');
  });
});

describe('connectionHolds', () => {
  it('holds only a granted permission that an agent may still hold', () => {
    const granted = connection({ permissions: ['kanban:read', 'placeholder:read'] });
    expect(connectionHolds(granted, 'kanban:read')).toBe(true);
    expect(connectionHolds(granted, 'kanban:write')).toBe(false);
    expect(connectionHolds(granted, 'placeholder:read')).toBe(false);
  });
});

describe('isLastUsedSaveDue', () => {
  it('is due once the save interval has passed since the last use', () => {
    expect(isLastUsedSaveDue(connection(), at(LAST_USED_SAVE_INTERVAL_MS - 1))).toBe(false);
    expect(isLastUsedSaveDue(connection(), at(LAST_USED_SAVE_INTERVAL_MS))).toBe(true);
  });
});

describe('connectionEndsAt', () => {
  it('is the idle end while it comes first, then the absolute end', () => {
    expect(connectionEndsAt(connection())).toStrictEqual(at(CONNECTION_IDLE_TIMEOUT_MS));
    const usedLate = connection({ lastUsedAt: at(CONNECTION_ABSOLUTE_LIFETIME_MS - DAY_MS) });
    expect(connectionEndsAt(usedLate)).toStrictEqual(at(CONNECTION_ABSOLUTE_LIFETIME_MS));
  });
});

describe('connectionHistoryCutoff', () => {
  it('keeps 30 days after the end, counting an idle connection as ended 30 days after its last use', () => {
    const { endedBefore, idleSince } = connectionHistoryCutoff(at(100 * DAY_MS));
    expect(endedBefore).toStrictEqual(at(70 * DAY_MS));
    expect(idleSince).toStrictEqual(at(40 * DAY_MS));
  });
});
