import { describe, expect, it } from 'vitest';
import { sdkLoggerFor } from '../../../../src/mcp/adapters/inbound/http/sdk-logger.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';

/** An SDK logger over a JsonLogger at info, with the lines it writes. */
function infoLogger() {
  const lines: Array<Record<string, unknown>> = [];
  const logger = sdkLoggerFor(new JsonLogger('info', (line) => lines.push(JSON.parse(line) as Record<string, unknown>)));
  return { logger, lines };
}

describe('sdkLoggerFor', () => {
  it('keeps the per-request JSON-mode notice out at info', () => {
    const { logger, lines } = infoLogger();
    logger.warn("responseMode: 'json' drops mid-call notifications.");
    expect(lines).toStrictEqual([]);
  });

  it('writes any other SDK warning as a warning', () => {
    const { logger, lines } = infoLogger();
    logger.warn('Subscription limit reached');
    expect(lines).toMatchObject([{ level: 'warn', msg: 'mcp_sdk_warning', detail: 'Subscription limit reached' }]);
  });
});
