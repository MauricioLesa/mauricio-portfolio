import { SessionConflictError } from './ports/session-store.js';

/** Attempts at a write that a concurrent update can conflict with (FR-054). */
export const CONFLICT_ATTEMPTS = 3;

/** Runs a session store write again after a `SessionConflictError`, up to `CONFLICT_ATTEMPTS` times; any other error is not retried. */
export async function withConflictRetry<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof SessionConflictError) || attempt >= CONFLICT_ATTEMPTS) throw error;
    }
  }
}
