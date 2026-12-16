import type { Uuid } from '../../shared/domain/ids.js';
import type { Session } from './session.js';

/** The actions written to the audit log (data-model.md). */
export type AuditAction = 'sign_in' | 'sign_out' | 'session_revoked' | 'refresh_failed';

/** One audit row: who did what to which session, and when. */
export interface AuditEntry {
  readonly action: AuditAction;
  readonly actor: string;
  readonly sessionId: Uuid;
  readonly at: Date;
}

/** The audit entry for an action on a session, attributed to the session's user. */
export function auditEntry(action: AuditAction, session: Pick<Session, 'id' | 'userSub'>, now: Date): AuditEntry {
  return { action, actor: session.userSub, sessionId: session.id, at: now };
}
