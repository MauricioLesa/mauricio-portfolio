import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, requireConfig } from '@/server/config';

describe('parseConfig', () => {
  it('applies the defaults to an empty environment', () => {
    expect(parseConfig({})).toMatchObject({
      AWS_MODE: 'fake',
      AWS_REGION: 'us-east-2',
      CHAT_PROVIDER: 'fake',
      RATE_LIMIT_CHAT_PER_HOUR: 20,
      RATE_LIMIT_CV_PER_HOUR: 10,
      EVAL_MAX_COST_USD: 0.5,
    });
  });

  it('leaves the spend caps unset, so a real provider has to set them', () => {
    const config = parseConfig({});
    expect(config.SPEND_CAP_DAILY_USD).toBeUndefined();
    expect(config.SPEND_CAP_MONTHLY_USD).toBeUndefined();
  });

  it('treats an empty value (KEY= in a .env file) as unset', () => {
    expect(parseConfig({ AWS_MODE: '', RATE_LIMIT_CHAT_PER_HOUR: '' })).toMatchObject({
      AWS_MODE: 'fake',
      RATE_LIMIT_CHAT_PER_HOUR: 20,
    });
  });

  it('parses numbers and enums', () => {
    expect(
      parseConfig({ AWS_MODE: 'real', CHAT_PROVIDER: 'anthropic', CHAT_EFFORT: 'low', SPEND_CAP_DAILY_USD: '0.25' }),
    ).toMatchObject({ AWS_MODE: 'real', CHAT_PROVIDER: 'anthropic', CHAT_EFFORT: 'low', SPEND_CAP_DAILY_USD: 0.25 });
  });

  it('lists every invalid key in one error, without the values', () => {
    let error: unknown;
    try {
      parseConfig({ AWS_MODE: 'prod', SPEND_CAP_DAILY_USD: '-1', RATE_LIMIT_CHAT_PER_HOUR: 'lots', ANTHROPIC_API_KEY: 'hunter2' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as Error).message;
    expect(message).toContain('AWS_MODE');
    expect(message).toContain('SPEND_CAP_DAILY_USD');
    expect(message).toContain('RATE_LIMIT_CHAT_PER_HOUR');
    expect(message).not.toContain('prod');
    expect(message).not.toContain('lots');
  });
});

describe('requireConfig', () => {
  it('returns a set value and names a missing one', () => {
    expect(requireConfig(parseConfig({ DYNAMO_TABLE_NAME: 'Portfolio' }), 'DYNAMO_TABLE_NAME')).toBe('Portfolio');
    expect(() => requireConfig(parseConfig({}), 'DYNAMO_TABLE_NAME')).toThrow('Set DYNAMO_TABLE_NAME');
  });
});
