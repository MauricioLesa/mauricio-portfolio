import { describe, expect, it } from 'vitest';
import { createLogger } from '@/server/log';

function capture() {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line), () => new Date('2026-11-29T10:00:00Z'));
  const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines, parsed };
}

describe('log', () => {
  it('writes one JSON object per line with level, message and time', () => {
    const { logger, lines, parsed } = capture();
    logger.info('chat.turn', { rounds: 1 });
    logger.warn('slow');
    logger.error('failed', { error: new Error('boom') });
    expect(lines).toHaveLength(3);
    expect(parsed()).toEqual([
      { rounds: 1, level: 'info', msg: 'chat.turn', time: '2026-11-29T10:00:00.000Z' },
      { level: 'warn', msg: 'slow', time: '2026-11-29T10:00:00.000Z' },
      { error: { name: 'Error', message: 'boom' }, level: 'error', msg: 'failed', time: '2026-11-29T10:00:00.000Z' },
    ]);
  });

  it('logs a model call with model, usage, cost, latency and outcome', () => {
    const { logger, parsed } = capture();
    const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 };
    logger.aiCall({ model: 'claude-haiku-5-5', usage, costUsd: 0.00002, latencyMs: 800, outcome: 'end_turn', turnId: 't1' });
    expect(parsed()[0]).toMatchObject({
      msg: 'ai.call',
      model: 'claude-haiku-5-5',
      usage,
      costUsd: 0.00002,
      latencyMs: 800,
      outcome: 'end_turn',
      turnId: 't1',
      channel: 'site',
    });
  });

  it('drops IPs, visitor hashes and secrets at any depth', () => {
    const { logger, lines } = capture();
    logger.info('request', {
      ip: '203.0.113.7',
      visitor_hash: 'abc123',
      nested: { clientIP: '203.0.113.8', apiKey: 'sk-test', kept: true },
      list: [{ visitorHash: 'def456', secret: 's3cret' }],
    });
    const line = lines[0]!;
    for (const value of ['203.0.113.7', '203.0.113.8', 'abc123', 'def456', 'sk-test', 's3cret']) {
      expect(line).not.toContain(value);
    }
    expect(JSON.parse(line)).toMatchObject({ nested: { kept: true }, list: [{}] });
  });

  it('drops keys that contain a sensitive word, and keeps look-alikes such as tooltip and inputTokens', () => {
    const { logger, lines } = capture();
    logger.info('request', {
      anthropicApiKey: 'v1',
      accessToken: 'v2',
      sessionToken: 'v3',
      'x-api-key': 'v4',
      cookie: 'v5',
      ipAddress: 'v6',
      remoteAddress: 'v7',
      'x-forwarded-for': 'v8',
      visitorHashPrefix: 'v9',
      dbPassword: 'v10',
      tokenValue: 'v11',
      refreshTokens: 'v12',
      token_secret_id: 'v13',
      privateKey: 'v14',
      awsCredentials: 'v15',
      bearer: 'v16',
      jwtPayload: 'v17',
      tooltip: 'kept',
      usage: { inputTokens: 3, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 },
      maxTokens: 1024,
    });
    const line = lines[0]!;
    for (let i = 1; i <= 17; i++) expect(line).not.toContain(`"v${i}"`);
    expect(JSON.parse(line)).toMatchObject({
      tooltip: 'kept',
      usage: { inputTokens: 3, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 },
      maxTokens: 1024,
    });
  });

  it("doesn't let caller data overwrite level, msg or time", () => {
    const { logger, parsed } = capture();
    logger.info('real', { level: 'error', msg: 'fake', time: 'never' });
    expect(parsed()[0]).toMatchObject({ level: 'info', msg: 'real', time: '2026-11-29T10:00:00.000Z' });
  });
});
