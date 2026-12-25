import type { AuditEntry } from '../../domain/audit-entry.js';
import type { Connection } from '../../domain/connection.js';

/** Injection token for the ConnectionStore port. */
export const CONNECTION_STORE = Symbol('ConnectionStore');

/** Apps the admin approved, each written together with its audit row in one transaction. */
export interface ConnectionStore {
  /** Saves an approved connection, bound to the OAuth grant that carries its tokens, with its audit row. */
  create(request: { connection: Connection; grantId: string; audit: AuditEntry }): Promise<void>;
  /** Writes the audit row of a refused app; a refusal stores nothing else. */
  recordRefusal(audit: AuditEntry): Promise<void>;
}
