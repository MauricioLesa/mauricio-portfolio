import type { Clock } from '../../shared/application/ports/clock.js';
import { IDLE_TIMEOUT_MS } from '../domain/session.js';
import type { SessionStore } from './ports/session-store.js';

/** Cleanup runs at most this often per instance. */
export const CLEAN_UP_INTERVAL_MS = 60 * 60_000;

/** Deletes revoked, expired and idle sessions, at most once an hour; audit rows stay (T048). */
export class CleanUpSessions {
  private lastRunAt: Date | undefined;

  constructor(
    private readonly sessions: SessionStore,
    private readonly clock: Clock,
  ) {}

  /** Returns how many sessions were deleted, or undefined when the last run was under an hour ago. */
  async execute(): Promise<number | undefined> {
    const now = this.clock.now();
    if (this.lastRunAt !== undefined && now.getTime() - this.lastRunAt.getTime() < CLEAN_UP_INTERVAL_MS) return undefined;
    const deleted = await this.sessions.deleteEnded(now, new Date(now.getTime() - IDLE_TIMEOUT_MS));
    this.lastRunAt = now;
    return deleted;
  }
}
