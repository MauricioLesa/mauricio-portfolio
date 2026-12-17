import type { Uuid } from '../../shared/domain/ids.js';
import type { Role } from './permissions.js';

const MINUTE_MS = 60_000;

/** A session ends after this long without a request (FR-026). */
export const IDLE_TIMEOUT_MS = 30 * MINUTE_MS;
/** A session ends this long after sign-in, whatever the activity (FR-026). */
export const ABSOLUTE_LIFETIME_MS = 8 * 60 * MINUTE_MS;
/** The role is confirmed with Cognito again after this long (FR-025). */
export const ROLE_CONFIRMATION_INTERVAL_MS = 15 * MINUTE_MS;
/** Every authenticated request, reads included, counts as activity; last-seen is saved at most this often to avoid a database write on each request (FR-026). */
export const LAST_SEEN_SAVE_INTERVAL_MS = MINUTE_MS;
/** How long one request holds the right to refresh before another may try (research R7). */
export const REFRESH_CLAIM_MS = 30_000;

/** A server-side session; the cookie's secret key is not part of it. */
export interface Session {
  readonly id: Uuid;
  readonly userSub: string;
  readonly role: Role;
  readonly email: string;
  readonly csrfToken: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly roleConfirmedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly refreshingUntil: Date | null;
}

/** Whether a session can be used, and if not, why. */
export type SessionState = 'active' | 'revoked' | 'idle_expired' | 'absolute_expired';

/** A new session starting now, confirmed and seen now, ending after the absolute lifetime. */
export function newSession(
  fields: Pick<Session, 'id' | 'userSub' | 'role' | 'email' | 'csrfToken'>,
  now: Date,
): Session {
  return {
    ...fields,
    createdAt: now,
    lastSeenAt: now,
    roleConfirmedAt: now,
    expiresAt: new Date(now.getTime() + ABSOLUTE_LIFETIME_MS),
    revokedAt: null,
    refreshingUntil: null,
  };
}

/** Applies the revocation, absolute and idle rules, in that order. */
export function sessionState(session: Session, now: Date): SessionState {
  if (session.revokedAt !== null) return 'revoked';
  if (now.getTime() >= session.expiresAt.getTime()) return 'absolute_expired';
  if (now.getTime() >= session.lastSeenAt.getTime() + IDLE_TIMEOUT_MS) return 'idle_expired';
  return 'active';
}

/** True when the role was last confirmed long enough ago to ask Cognito again. */
export function isRoleConfirmationDue(session: Session, now: Date): boolean {
  return now.getTime() >= session.roleConfirmedAt.getTime() + ROLE_CONFIRMATION_INTERVAL_MS;
}

/** True when last-seen is at least one save interval old, so this request saves it again. */
export function isLastSeenSaveDue(session: Session, now: Date): boolean {
  return now.getTime() >= session.lastSeenAt.getTime() + LAST_SEEN_SAVE_INTERVAL_MS;
}

/** True when no other request holds an unexpired claim to refresh this session. */
export function isRefreshClaimFree(session: Session, now: Date): boolean {
  return session.refreshingUntil === null || session.refreshingUntil.getTime() <= now.getTime();
}

/** The time a refresh claim taken now stops blocking other requests. */
export function refreshClaimExpiry(now: Date): Date {
  return new Date(now.getTime() + REFRESH_CLAIM_MS);
}
