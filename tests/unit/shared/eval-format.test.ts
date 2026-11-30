import { describe, expect, it } from 'vitest';
import { formatDay, formatMs, formatPercent, formatUsd } from '@/shared/eval-format';

describe('eval-format', () => {
  it('writes rates as percentages with at most one decimal', () => {
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(0.9)).toBe('90%');
    expect(formatPercent(35 / 38)).toBe('92.1%');
    expect(formatPercent(0)).toBe('0%');
  });

  it('writes costs in dollars to 4 decimals', () => {
    expect(formatUsd(0.0024)).toBe('$0.0024');
    expect(formatUsd(0)).toBe('$0.0000');
  });

  it('writes latency as whole milliseconds with thousands separators', () => {
    expect(formatMs(1900)).toBe('1,900 ms');
    expect(formatMs(812.6)).toBe('813 ms');
  });

  it('writes the UTC day of a timestamp, whatever its offset', () => {
    expect(formatDay('2026-11-24T15:00:00.000Z')).toBe('2026-11-24');
    expect(formatDay('2026-11-24T22:30:00.000-03:00')).toBe('2026-11-25');
  });
});
