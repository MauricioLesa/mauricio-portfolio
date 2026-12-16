import { describe, expect, it } from 'vitest';
import { JsonLogger } from '../../../src/platform/logging/logger.js';

/** A logger whose lines are parsed into objects. */
function capture(level: 'debug' | 'info' | 'warn' | 'error') {
  const lines: Array<Record<string, unknown>> = [];
  const logger = new JsonLogger(level, (line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  return { logger, lines };
}

describe('JsonLogger', () => {
  it('writes one JSON line with time, level, message and fields', () => {
    const { logger, lines } = capture('info');
    logger.info('request', { method: 'GET', status: 200 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'info', msg: 'request', method: 'GET', status: 200 });
    expect(Number.isNaN(Date.parse(String(lines[0]!.time)))).toBe(false);
  });

  it('skips entries below the minimum level', () => {
    const { logger, lines } = capture('warn');
    logger.debug('d');
    logger.log('i');
    logger.warn('w');
    logger.error('e');
    expect(lines.map((line) => line.level)).toStrictEqual(['warn', 'error']);
  });

  it('keeps the context Nest passes and describes errors', () => {
    const { logger, lines } = capture('info');
    logger.log('Mapped route', 'RouterExplorer');
    logger.error(new TypeError('boom'));
    expect(lines[0]).toMatchObject({ msg: 'Mapped route', context: 'RouterExplorer' });
    expect(lines[1]).toMatchObject({ level: 'error', msg: 'TypeError', error: { name: 'TypeError', message: 'boom' } });
  });

  it('redacts sensitive fields before writing', () => {
    const { logger, lines } = capture('info');
    logger.info('sign-in failed', { cookie: 'secret', reason: 'state_mismatch' });
    expect(lines[0]).toMatchObject({ cookie: '[redacted]', reason: 'state_mismatch' });
  });

  it('never lets a field overwrite time, level or msg', () => {
    const { logger, lines } = capture('info');
    logger.info('real', { level: 'debug', msg: 'fake', time: 'never' });
    expect(lines[0]).toMatchObject({ level: 'info', msg: 'real' });
    expect(lines[0]!.time).not.toBe('never');
  });

  it('writes a fallback line when a field cannot be serialised', () => {
    const { logger, lines } = capture('info');
    logger.info('with bigint', { count: 10n });
    expect(lines[0]).toMatchObject({ level: 'info', msg: 'log_entry_not_serializable' });
  });
});
