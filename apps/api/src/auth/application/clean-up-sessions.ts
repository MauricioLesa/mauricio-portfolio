import type { Clock } from '../../shared/application/ports/clock.js';
import { connectionHistoryCutoff } from '../domain/connection.js';
import { historyCutoff } from '../domain/session.js';
import type { ConnectionStore } from './ports/connection-store.js';
import type { OAuthRecordHistory } from './ports/oauth-record-history.js';
import { SessionConflictError, type SessionStore } from './ports/session-store.js';

/** Cleanup runs at most this often per instance. */
export const CLEAN_UP_INTERVAL_MS = 60 * 60_000;
/** After a failed run (database down, or not migrated yet), the next try waits this long. */
export const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

/** What one run did: how many rows it deleted, or why it did nothing. */
export type CleanUpResult =
  | { ran: true; sessions: number; auditEntries: number; connections: number; oauthRecords: number }
  | { ran: false; reason: 'not_due' | 'running' | 'conflict' };

/**
 * Deletes ended sessions, ended connections and audit entries once they are older than the retention period, and
 * the OAuth server's expired records, at most once
 * an hour per instance (T048). Requests start it without waiting for it (CleanUpSessionsMiddleware).
 * Safe to run on several instances at once: deleting is idempotent, and a run that collides with
 * another (DSQL 40001) just stops.
 */
export class CleanUpSessions {
  private lastStartedAt: Date | undefined;
  private running = false;

  constructor(
    private readonly sessions: SessionStore,
    private readonly connections: ConnectionStore,
    private readonly oauthRecords: OAuthRecordHistory,
    private readonly clock: Clock,
  ) {}

  async execute(): Promise<CleanUpResult> {
    const now = this.clock.now();
    if (this.running) return { ran: false, reason: 'running' };
    if (this.lastStartedAt !== undefined && now.getTime() - this.lastStartedAt.getTime() < CLEAN_UP_INTERVAL_MS) {
      return { ran: false, reason: 'not_due' };
    }
    // Claimed before the first await, so a concurrent request on this instance does not start a second run.
    this.lastStartedAt = now;
    this.running = true;
    try {
      const { endedBefore, idleSince } = historyCutoff(now);
      const history = await this.sessions.deleteHistory(endedBefore, idleSince);
      const ended = connectionHistoryCutoff(now);
      const connections = await this.connections.deleteHistory(ended.endedBefore, ended.idleSince);
      return { ran: true, ...history, connections, oauthRecords: await this.oauthRecords.deleteExpired(now) };
    } catch (error) {
      if (error instanceof SessionConflictError) return { ran: false, reason: 'conflict' };
      // Due again in a few minutes rather than an hour, but not on every request.
      this.lastStartedAt = new Date(now.getTime() - CLEAN_UP_INTERVAL_MS + RETRY_AFTER_FAILURE_MS);
      throw error;
    } finally {
      this.running = false;
    }
  }
}
