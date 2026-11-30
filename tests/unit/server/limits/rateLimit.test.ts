import { describe, expect, it } from 'vitest';
import { memoryCounters, type Counters } from '@/server/limits/counters';
import { checkAndCountRate } from '@/server/limits/rateLimit';

const at = (iso: string) => new Date(iso);

async function times(n: number, fn: () => Promise<unknown>) {
  for (let i = 0; i < n; i++) await fn();
}

describe('checkAndCountRate', () => {
  it('allows the 20th chat request in an hour and denies the 21st', async () => {
    const counters = memoryCounters();
    const now = at('2026-11-29T14:00:00Z');
    const check = () => checkAndCountRate(counters, 'chat', 'v1', { limitPerHour: 20, now });

    await times(19, check);
    expect(await check()).toEqual({ allowed: true });
    expect(await check()).toMatchObject({ allowed: false });
  });

  it('returns the seconds left to the next UTC hour when denied', async () => {
    const counters = memoryCounters();
    const now = at('2026-11-29T14:45:30Z');
    await checkAndCountRate(counters, 'cv', 'v1', { limitPerHour: 1, now });
    expect(await checkAndCountRate(counters, 'cv', 'v1', { limitPerHour: 1, now })).toEqual({
      allowed: false,
      retryAfterSeconds: 14 * 60 + 30,
    });
  });

  it('starts a new count in the next hour window', async () => {
    const counters = memoryCounters();
    const check = (now: Date) => checkAndCountRate(counters, 'chat', 'v1', { limitPerHour: 20, now });
    await times(21, () => check(at('2026-11-29T14:59:59Z')));
    expect(await check(at('2026-11-29T15:00:00Z'))).toEqual({ allowed: true });
  });

  it('counts each kind and each visitor separately', async () => {
    const counters = memoryCounters();
    const now = at('2026-11-29T14:00:00Z');
    await checkAndCountRate(counters, 'cv', 'v1', { limitPerHour: 1, now });
    expect(await checkAndCountRate(counters, 'chat', 'v1', { limitPerHour: 1, now })).toEqual({ allowed: true });
    expect(await checkAndCountRate(counters, 'cv', 'v2', { limitPerHour: 1, now })).toEqual({ allowed: true });
  });

  it('adds 1 to RATE#<kind>#<visitorHash> / W#<yyyy-mm-ddThh>, expiring 2 h after the window start', async () => {
    const calls: unknown[][] = [];
    const spy: Counters = {
      get: async () => 0,
      add: async (...args) => {
        calls.push(args);
        return 1;
      },
    };
    await checkAndCountRate(spy, 'cv', 'abc', { limitPerHour: 10, now: at('2026-11-29T14:45:30Z') });
    const windowStart = Date.parse('2026-11-29T14:00:00Z') / 1000;
    expect(calls).toEqual([['RATE#cv#abc', 'W#2026-11-29T14', 1, windowStart + 2 * 3600]]);
  });
});
