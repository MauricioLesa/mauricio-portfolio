import { describe, expect, it } from 'vitest';
import { base64UrlLength, toBase64Url } from '../../src/shared/domain/encoding.js';

describe('base64UrlLength', () => {
  it('matches the length toBase64Url gives, with and without a partial last group', () => {
    for (const byteCount of [30, 31, 32, 33]) expect(base64UrlLength(byteCount)).toBe(toBase64Url(new Uint8Array(byteCount)).length);
  });
});

describe('toBase64Url', () => {
  it('uses the URL-safe alphabet without padding', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(toBase64Url(new Uint8Array([1]))).toBe('AQ');
  });
});
