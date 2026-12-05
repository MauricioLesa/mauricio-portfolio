import { describe, expect, it } from 'vitest';
import { FAKE_MODEL_ID } from '@/server/assistant/fakeModelId';
import { estimateCostUsd, PRICING_VERSION } from '@/server/assistant/pricing';

// T060: the price table. One million tokens of a kind costs exactly that kind's rate.
const none = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const M = 1_000_000;

describe('estimateCostUsd', () => {
  it('prices input, output, cache-read and cache-write tokens for Haiku 5.5', () => {
    expect(estimateCostUsd('claude-haiku-5-5', { ...none, inputTokens: M })).toBeCloseTo(0.1, 10);
    expect(estimateCostUsd('claude-haiku-5-5', { ...none, outputTokens: M })).toBeCloseTo(0.5, 10);
    expect(estimateCostUsd('claude-haiku-5-5', { ...none, cacheReadTokens: M })).toBeCloseTo(0.01, 10);
    expect(estimateCostUsd('claude-haiku-5-5', { ...none, cacheWriteTokens: M })).toBeCloseTo(0.125, 10);
  });

  it('adds the token kinds together', () => {
    const usage = { inputTokens: 2000, outputTokens: 300, cacheReadTokens: 1000, cacheWriteTokens: 400 };
    expect(estimateCostUsd('claude-haiku-5-5', usage)).toBeCloseTo((2000 * 0.1 + 300 * 0.5 + 1000 * 0.01 + 400 * 0.125) / M, 12);
  });

  it('is zero for no tokens', () => {
    expect(estimateCostUsd('claude-haiku-5-5', none)).toBe(0);
  });

  // Owner decision 2026-11-29: an unknown model is priced high on purpose, not rejected, so the
  // spend caps trip early instead of the assistant failing.
  it('prices an unknown model at $15 per million input or output tokens', () => {
    const usage = { ...none, inputTokens: 1000, outputTokens: 1000 };
    expect(estimateCostUsd('some-new-model', usage)).toBeCloseTo((2000 * 15) / M, 12);
    expect(estimateCostUsd('some-new-model', usage)).toBeGreaterThan(estimateCostUsd('claude-haiku-5-5', usage) * 20);
  });

  // The offline fake model costs nothing, so local and CI chat turns don't fill the spend caps.
  it('prices the fake model at zero', () => {
    const usage = { inputTokens: M, outputTokens: M, cacheReadTokens: M, cacheWriteTokens: M };
    expect(estimateCostUsd(FAKE_MODEL_ID, usage)).toBe(0);
  });

  it('has a dated price-table version', () => {
    expect(PRICING_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
