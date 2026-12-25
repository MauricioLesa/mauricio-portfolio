import type { Uuid } from '../../shared/domain/ids.js';
import { type ClientLocation, UNKNOWN_LOCATION } from './client-location.js';
import type { Session } from './session.js';

/** The actions written to the audit log (data-model.md). */
export type AuditAction = 'sign_in' | 'sign_out' | 'session_revoked' | 'connection_approved' | 'connection_refused' | 'connection_revoked';

/**
 * How an audited action ended (data-model.md):
 * - `ok`: a sign-in, sign-out, approval, refusal or revocation that completed;
 * - `replaced`: a session revoked because the same browser signed in again.
 */
export type AuditOutcome = 'ok' | 'replaced';

/** One audit row: who did what, from which session, with what outcome, and when. */
export interface AuditEntry {
  readonly action: AuditAction;
  readonly actor: string;
  readonly sessionId: Uuid;
  readonly outcome: AuditOutcome;
  readonly at: Date;
  /** Where the request that caused it came from. */
  readonly location: ClientLocation;
}

/** The audit entry for an action on a session, attributed to the session's user, from a request at `location`. */
export function auditEntry(
  action: AuditAction,
  session: Pick<Session, 'id' | 'userSub'>,
  outcome: AuditOutcome,
  now: Date,
  location: ClientLocation = UNKNOWN_LOCATION,
): AuditEntry {
  return { action, actor: session.userSub, sessionId: session.id, outcome, at: now, location };
}
