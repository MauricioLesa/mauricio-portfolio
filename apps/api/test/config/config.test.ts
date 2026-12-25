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

  describe('origin secret', () => {
    const SECRET = 'origin-secret-value-0123456789abcdef7a';

    it('is required on Lambda', () => {
      expect(configError({ ...REQUIRED, AWS_LAMBDA_FUNCTION_NAME: 'portfolio-api-server' })).toContain('ORIGIN_SECRET');
    });

    it('reads the current and the previous secret, current first', () => {
      const previous = `${SECRET}-old`;
      expect(loadConfig({ ...REQUIRED, AWS_LAMBDA_FUNCTION_NAME: 'f', ORIGIN_SECRET: SECRET, ORIGIN_SECRET_PREVIOUS: previous }).originSecrets).toStrictEqual([SECRET, previous]);
    });

    it('is absent off Lambda when not set', () => {
      expect(loadConfig(REQUIRED).originSecrets).toBeUndefined();
    });

    it.each([['too short', 'short-7a'], ['with a space', `${SECRET} 7a`]])('refuses a secret %s, without printing it', (_case, value) => {
      const message = configError({ ...REQUIRED, ORIGIN_SECRET: value });
      expect(message).toContain('ORIGIN_SECRET');
      expect(message).not.toContain('7a');
    });

    it('needs the current secret with the previous one', () => {
      expect(configError({ ...REQUIRED, ORIGIN_SECRET_PREVIOUS: SECRET })).toContain('ORIGIN_SECRET');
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

  describe('AWS auth settings', () => {
    const AWS = {
      COGNITO_DOMAIN: 'https://login.example.auth.us-east-2.amazoncognito.com',
      COGNITO_ISSUER: 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_abc',
      COGNITO_CLIENT_ID: 'client123',
      COGNITO_REDIRECT_URI: 'https://site.example/api/auth/callback',
      DSQL_ENDPOINT: 'abc.dsql.us-east-2.on.aws',
      AWS_REGION: 'us-east-2',
    };

    it('reads them all together', () => {
      expect(loadConfig({ ...REQUIRED, ...AWS }).awsAuth).toStrictEqual({
        cognitoDomain: AWS.COGNITO_DOMAIN,
        cognitoIssuer: AWS.COGNITO_ISSUER,
        cognitoClientId: 'client123',
        cognitoRedirectUri: AWS.COGNITO_REDIRECT_URI,
        dsqlEndpoint: AWS.DSQL_ENDPOINT,
        region: 'us-east-2',
      });
    });

    it('leaves them out when none is set, or only AWS_REGION, or all are empty', () => {
      expect(loadConfig(REQUIRED).awsAuth).toBeUndefined();
      expect(loadConfig({ ...REQUIRED, AWS_REGION: 'us-east-2' }).awsAuth).toBeUndefined();
      expect(loadConfig({ ...REQUIRED, ...Object.fromEntries(Object.keys(AWS).map((key) => [key, ''])) }).awsAuth).toBeUndefined();
    });

    it('names every missing one when only some are set', () => {
      const message = configError({ ...REQUIRED, COGNITO_DOMAIN: AWS.COGNITO_DOMAIN });
      for (const name of Object.keys(AWS).filter((key) => key !== 'COGNITO_DOMAIN')) expect(message).toContain(name);
    });

    it.each([
      ['COGNITO_DOMAIN', 'http://login.example'],
      ['COGNITO_ISSUER', 'https://cognito-idp.example/pool/'],
      ['COGNITO_REDIRECT_URI', 'https://site.example/callback?x=1'],
      ['AWS_REGION', 'mars'],
    ])('refuses an invalid %s', (key, value) => {
      expect(configError({ ...REQUIRED, ...AWS, [key]: value })).toContain(key);
    });
  });

  describe('OAuth server settings', () => {
    const KEY = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'private-part-4b1d' };
    const OAUTH = { OAUTH_JWKS: JSON.stringify({ keys: [KEY] }), OAUTH_COOKIE_KEYS: 'cookie-key-0123456789abcdef0123456789,cookie-key-older-0123456789abcdef01234' };

    it('reads both together, and leaves the server off when neither is set', () => {
      expect(loadConfig({ ...REQUIRED, ...OAUTH }).oauthServer).toStrictEqual({
        jwks: { keys: [KEY] },
        cookieKeys: ['cookie-key-0123456789abcdef0123456789', 'cookie-key-older-0123456789abcdef01234'],
      });
      expect(loadConfig(REQUIRED).oauthServer).toBeUndefined();
    });

    it('names the missing one when only one is set', () => {
      expect(configError({ ...REQUIRED, OAUTH_JWKS: OAUTH.OAUTH_JWKS })).toContain('OAUTH_COOKIE_KEYS');
      expect(configError({ ...REQUIRED, OAUTH_COOKIE_KEYS: OAUTH.OAUTH_COOKIE_KEYS })).toContain('OAUTH_JWKS');
    });

    it.each([
      ['OAUTH_JWKS', 'not json 4b1d'],
      ['OAUTH_JWKS', JSON.stringify({ keys: [] })],
      ['OAUTH_JWKS', JSON.stringify({ keys: [{ ...KEY, d: undefined }] })],
      ['OAUTH_JWKS', JSON.stringify({ keys: [{ ...KEY, kty: 'RSA' }] })],
      ['OAUTH_COOKIE_KEYS', 'short-4b1d'],
    ])('refuses an invalid %s without printing it', (key, value) => {
      const message = configError({ ...REQUIRED, ...OAUTH, [key]: value });
      expect(message).toContain(key);
      expect(message).not.toContain('4b1d');
    });
  });
});
