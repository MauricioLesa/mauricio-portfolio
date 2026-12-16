import { describe, expect, it } from 'vitest';
import { csrfTokenMatches, isAllowedOrigin, isStateChanging } from '../../../../src/auth/adapters/inbound/http/csrf.js';

describe('isStateChanging', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'post'])('%s changes state', (method) => expect(isStateChanging(method)).toBe(true));
  it.each(['GET', 'HEAD', 'OPTIONS'])('%s does not', (method) => expect(isStateChanging(method)).toBe(false));
});

describe('isAllowedOrigin', () => {
  it.each([
    [undefined, false],
    ['null', false],
    ['https://site.example.evil', false],
    ['http://site.example', false],
    ['https://site.example/', false],
    ['https://site.example', true],
  ])('Origin %s is allowed: %s', (origin, allowed) => {
    expect(isAllowedOrigin(origin, 'https://site.example')).toBe(allowed);
  });
});

describe('csrfTokenMatches', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['token-x', false],
    ['token', false],
    ['token-1', true],
  ])('header %s matches: %s', (header, matches) => {
    expect(csrfTokenMatches(header, 'token-1')).toBe(matches);
  });
});
