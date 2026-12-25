import { describe, expect, it } from 'vitest';
import { redirectTarget } from '../../../src/auth/domain/redirect-target.js';

describe('redirectTarget', () => {
  it.each(['http://127.0.0.1:53121/callback', 'http://localhost/callback', 'http://[::1]:8080/cb'])('marks %s as loopback', (uri) => {
    expect(redirectTarget(uri).loopback).toBe(true);
  });

  it('gives the host with its port, and does not take a look-alike for loopback', () => {
    expect(redirectTarget('http://127.0.0.1:53121/callback').host).toBe('127.0.0.1:53121');
    expect(redirectTarget('https://localhost.attacker.example/cb')).toStrictEqual({ host: 'localhost.attacker.example', loopback: false });
  });
});
