import type { Uuid } from '../../shared/domain/ids.js';
import type { Session } from './session.js';

/** The actions written to the audit log (data-model.md). */
export type AuditAction = 'sign_in' | 'sign_out' | 'session_revoked' | 'refresh_failed';

/** `ok`, or a short reason code when the action failed (data-model.md). */
export type AuditOutcome = 'ok' | (string & {});

/** One audit row: who did what to which session, with what outcome, and when. */
export interface AuditEntry {
  readonly action: AuditAction;
  readonly actor: string;
  readonly sessionId: Uuid;
  readonly outcome: AuditOutcome;
  readonly at: Date;
}

/** The audit entry for an action on a session, attributed to the session's user. */
export function auditEntry(
  action: AuditAction,
  session: Pick<Session, 'id' | 'userSub'>,
  outcome: AuditOutcome,
  now: Date,
): AuditEntry {
  return { action, actor: session.userSub, sessionId: session.id, outcome, at: now };
}
