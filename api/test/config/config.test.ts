import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/config.js';

const REQUIRED = { SITE_ORIGIN: 'https://site.example' };

/** The message of the ConfigError loadConfig throws for these settings. */
function configError(env: NodeJS.ProcessEnv): string {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  throw new Error('loadConfig accepted the settings');
}

describe('loadConfig', () => {
  it('uses the defaults when only the required settings are set', () => {
    expect(loadConfig(REQUIRED)).toStrictEqual({ port: 4000, commit: 'unknown', logLevel: 'info', siteOrigin: 'https://site.example' });
  });

  it('reads every setting', () => {
    expect(loadConfig({ ...REQUIRED, PORT: '8080', COMMIT: 'abc1234', LOG_LEVEL: 'warn' })).toStrictEqual({
      port: 8080,
      commit: 'abc1234',
      logLevel: 'warn',
      siteOrigin: 'https://site.example',
    });
  });

  it('treats an empty COMMIT as unknown', () => {
    expect(loadConfig({ ...REQUIRED, COMMIT: '' }).commit).toBe('unknown');
  });

  it('names every invalid setting and never its value', () => {
    const message = configError({ PORT: 'not-a-port-1f3a', LOG_LEVEL: 'loud-9c2e' });
    expect(message).toContain('PORT');
    expect(message).toContain('LOG_LEVEL');
    expect(message).toContain('SITE_ORIGIN');
    expect(message).not.toMatch(/1f3a|9c2e/);
  });

  it.each(['https://site.example/', 'https://site.example/admin', 'ftp://site.example', 'site.example'])(
    'refuses SITE_ORIGIN %s, which is not a bare origin',
    (origin) => {
      expect(configError({ SITE_ORIGIN: origin })).toContain('SITE_ORIGIN');
    },
  );
});
