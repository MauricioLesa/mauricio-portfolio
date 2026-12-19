import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonLogger } from '../../../../platform/logging/logger.js';
import type { CleanUpSessions } from '../../../application/clean-up-sessions.js';

/**
 * Starts session-history cleanup after a response is sent (T048): no scheduler and no extra AWS resource.
 * The request never waits for it and never fails because of it; CleanUpSessions runs at most once an hour.
 */
export function createCleanUpTrigger(cleanUp: CleanUpSessions, logger: JsonLogger) {
  return (_request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    response.on('finish', () => {
      cleanUp.execute().then(
        (result) => {
          if (result.ran) logger.info('session_history_cleaned', { sessions: result.sessions, auditEntries: result.auditEntries });
          else if (result.reason === 'conflict') logger.info('session_history_cleanup_conflict', {});
        },
        // The error's name and our own message only (SessionStoreError carries just the SQLSTATE).
        (error: unknown) => logger.error('session_history_cleanup_failed', { error: error instanceof Error ? error.message : 'unknown' }),
      );
    });
    next();
  };
}
