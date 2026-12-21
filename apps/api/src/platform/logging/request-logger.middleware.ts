import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonLogger } from './logger.js';
import { withoutQuery } from './redact.js';

/** Express middleware that logs one line per finished request: method, path, status, duration. */
export function createRequestLogger(logger: JsonLogger) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    const startedAt = performance.now();
    response.on('finish', () => {
      const fields = {
        method: request.method,
        // Express rewrites url inside mounted middleware; originalUrl keeps the full path.
        path: withoutQuery((request as { originalUrl?: string }).originalUrl ?? request.url ?? ''),
        status: response.statusCode,
        durationMs: Math.round(performance.now() - startedAt),
      };
      if (response.statusCode >= 500) logger.error('request', fields);
      else if (response.statusCode >= 400) logger.warn('request', fields);
      else logger.info('request', fields);
    });
    next();
  };
}
