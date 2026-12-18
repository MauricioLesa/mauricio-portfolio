import { describe, expect, it } from 'vitest';
import { toBase64Url } from '../../src/shared/domain/encoding.js';

describe('toBase64Url', () => {
  it('uses the URL-safe alphabet without padding', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(toBase64Url(new Uint8Array([1]))).toBe('AQ');
  });
});
