import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/config.js';

describe('loadConfig', () => {
  it('uses the defaults when nothing is set', () => {
    expect(loadConfig({})).toStrictEqual({ port: 4000, commit: 'unknown', logLevel: 'info' });
  });

  it('reads every setting', () => {
    expect(loadConfig({ PORT: '8080', COMMIT: 'abc1234', LOG_LEVEL: 'warn' })).toStrictEqual({
      port: 8080,
      commit: 'abc1234',
      logLevel: 'warn',
    });
  });

  it('treats an empty COMMIT as unknown', () => {
    expect(loadConfig({ COMMIT: '' }).commit).toBe('unknown');
  });

  it('names every invalid setting and never its value', () => {
    let error: unknown;
    try {
      loadConfig({ PORT: 'not-a-port-1f3a', LOG_LEVEL: 'loud-9c2e' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as Error).message;
    expect(message).toContain('PORT');
    expect(message).toContain('LOG_LEVEL');
    expect(message).not.toMatch(/1f3a|9c2e/);
  });
});
