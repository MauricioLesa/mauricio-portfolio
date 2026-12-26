import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createCleanUpTrigger } from '../../../../src/auth/adapters/inbound/http/clean-up-trigger.middleware.js';
import { CleanUpSessions } from '../../../../src/auth/application/clean-up-sessions.js';
import { JsonLogger } from '../../../../src/platform/logging/logger.js';
import { FakeClock } from '../../../fakes/fake-clock.js';
import { NoOAuthRecordHistory } from '../../../../src/auth/adapters/outbound/not-configured.js';
import { InMemoryConnectionStore } from '../../../fakes/in-memory-connection-store.js';
import { InMemorySessionStore } from '../../../fakes/in-memory-session-store.js';
import { startTestApp } from '../../../fakes/test-app.js';

/** Runs the trigger for one request; returns whether `next` ran, the response, and the log lines. */
function triggerWith(deleteHistory: InMemorySessionStore['deleteHistory']) {
  const store = new InMemorySessionStore();
  store.deleteHistory = deleteHistory;
  const logLines: string[] = [];
  const trigger = createCleanUpTrigger(new CleanUpSessions(store, new InMemoryConnectionStore(), new NoOAuthRecordHistory(), new FakeClock()), new JsonLogger('info', (line) => logLines.push(line)));
  const response = new EventEmitter();
  let nextCalled = false;
  trigger({} as IncomingMessage, response as unknown as ServerResponse, () => {
    nextCalled = true;
  });
  return { nextCalled, response, logLines };
}

describe('createCleanUpTrigger', () => {
  it('lets the request through at once and starts cleanup only once the response is sent', async () => {
    let calls = 0;
    const { nextCalled, response } = triggerWith(async () => {
      calls += 1;
      return { sessions: 0, auditEntries: 0 };
    });
    expect([nextCalled, calls]).toStrictEqual([true, 0]);
    response.emit('finish');
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);
  });

  it('logs a failed cleanup without throwing', async () => {
    const { response, logLines } = triggerWith(async () => {
      throw new Error('session_store_delete_history_failed_42P01');
    });
    response.emit('finish');
    await new Promise((resolve) => setImmediate(resolve));
    expect(logLines.join('\n')).toContain('session_history_cleanup_failed');
  });

  it('answers a request while cleanup is still running', async () => {
    const testApp = await startTestApp();
    try {
      testApp.sessionStore.deleteHistory = () => new Promise(() => {});
      const response = await testApp.send('/api/health');
      expect(response.status).toBe(200);
      expect((await testApp.send('/api/health')).status).toBe(200);
    } finally {
      await testApp.app.close();
    }
  });
});
