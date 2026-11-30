import { describe, expect, it } from 'vitest';
import type { Counters } from '@/server/limits/counters';
import { recordSpend } from '@/server/limits/limits';

describe('recordSpend', () => {
  it('adds micro-USD to the day and month counters, expiring 40 and 400 days after now', async () => {
    const calls: unknown[][] = [];
    const spy: Counters = {
      get: async () => 0,
      add: async (...args) => {
        calls.push(args);
        return 0;
      },
    };
    const now = new Date('2026-11-29T14:45:30.500Z');
    await recordSpend(spy, 0.0012345, now);

    const nowSec = Math.floor(now.getTime() / 1000);
    expect(calls).toEqual([
      ['SPEND#DAY', '2026-11-29', 1235, nowSec + 40 * 86400],
      ['SPEND#MONTH', '2026-11', 1235, nowSec + 400 * 86400],
    ]);
  });
});
