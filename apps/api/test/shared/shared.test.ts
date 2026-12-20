import { describe, expect, it } from 'vitest';
import { CryptoRandomSource } from '../../src/shared/adapters/crypto-random-source.js';
import { SystemClock } from '../../src/shared/adapters/system-clock.js';
import { parseUuid } from '../../src/shared/domain/ids.js';

describe('parseUuid', () => {
  it('accepts a lowercase UUID and rejects anything else', () => {
    expect(parseUuid('3f2b8c9e-1d4a-4b6c-8e2f-0a1b2c3d4e5f')).toBe('3f2b8c9e-1d4a-4b6c-8e2f-0a1b2c3d4e5f');
    expect(parseUuid('3F2B8C9E-1D4A-4B6C-8E2F-0A1B2C3D4E5F')).toBeUndefined();
    expect(parseUuid('not-a-uuid')).toBeUndefined();
  });
});

describe('CryptoRandomSource', () => {
  const random = new CryptoRandomSource();

  it('returns the requested number of bytes, different each time', () => {
    const first = random.bytes(32);
    expect(first).toHaveLength(32);
    expect(Buffer.from(first).equals(Buffer.from(random.bytes(32)))).toBe(false);
  });

  it('returns valid UUIDs', () => {
    expect(parseUuid(random.uuid())).toBeDefined();
  });
});

describe('SystemClock', () => {
  it('returns the current time', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});
