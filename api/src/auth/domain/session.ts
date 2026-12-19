import type { Uuid } from '../../shared/domain/ids.js';
import { type ClientLocation, UNKNOWN_LOCATION } from './client-location.js';
import type { Role } from './permissions.js';

const MINUTE_MS = 60_000;

/** A session ends after this long without a request (FR-026). */
export const IDLE_TIMEOUT_MS = 30 * MINUTE_MS;
/** A session ends this long after sign-in, whatever the activity (FR-026). */
export const ABSOLUTE_LIFETIME_MS = 8 * 60 * MINUTE_MS;
/** Every authenticated request, reads included, counts as activity; last-seen is saved at most this often to avoid a database write on each request (FR-026). */
export const LAST_SEEN_SAVE_INTERVAL_MS = MINUTE_MS;
/** Ended sessions and audit entries are kept this long after they end, then deleted (FR-056, data-model.md). */
export const HISTORY_RETENTION_MS = 30 * 24 * 60 * MINUTE_MS;

/** A server-side session; the cookie's secret key is not part of it. The role is fixed at sign-in (FR-025). */
export interface Session {
  readonly id: Uuid;
  readonly userSub: string;
  readonly role: Role;
  readonly email: string;
  readonly csrfToken: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  /** Where the sign-in came from. */
  readonly location: ClientLocation;
}

/** Whether a session can be used, and if not, why. */
export type SessionState = 'active' | 'revoked' | 'idle_expired' | 'absolute_expired';

/** A new session starting now, seen now, ending after the absolute lifetime. */
export function newSession(
  fields: Pick<Session, 'id' | 'userSub' | 'role' | 'email' | 'csrfToken'> & { location?: ClientLocation },
  now: Date,
): Session {
  return {
    ...fields,
    location: fields.location ?? UNKNOWN_LOCATION,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + ABSOLUTE_LIFETIME_MS),
    revokedAt: null,
  };
}

/** Applies the revocation, absolute and idle rules, in that order. */
export function sessionState(session: Session, now: Date): SessionState {
  if (session.revokedAt !== null) return 'revoked';
  if (now.getTime() >= session.expiresAt.getTime()) return 'absolute_expired';
  if (now.getTime() >= session.lastSeenAt.getTime() + IDLE_TIMEOUT_MS) return 'idle_expired';
  return 'active';
}

/**
 * The cutoffs of history cleanup: sessions that ended at or before `endedBefore` go. A session ends
 * when it is revoked, at its absolute end, or an idle timeout after it was last seen, so an idle one
 * ended before the cutoff when it was last seen at or before `idleSince`.
 */
export function historyCutoff(now: Date): { endedBefore: Date; idleSince: Date } {
  const endedBefore = new Date(now.getTime() - HISTORY_RETENTION_MS);
  return { endedBefore, idleSince: new Date(endedBefore.getTime() - IDLE_TIMEOUT_MS) };
}

/** True when last-seen is at least one save interval old, so this request saves it again. */
export function isLastSeenSaveDue(session: Session, now: Date): boolean {
  return now.getTime() >= session.lastSeenAt.getTime() + LAST_SEEN_SAVE_INTERVAL_MS;
}
