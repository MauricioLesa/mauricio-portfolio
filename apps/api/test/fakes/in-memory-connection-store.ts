import type { AppToken, AppTokens } from '../../src/auth/application/ports/app-tokens.js';
import type { ConnectionStore } from '../../src/auth/application/ports/connection-store.js';
import { SessionConflictError } from '../../src/auth/application/ports/session-store.js';
import type { AuditEntry } from '../../src/auth/domain/audit-entry.js';
import type { Connection } from '../../src/auth/domain/connection.js';
import type { Uuid } from '../../src/shared/domain/ids.js';

/** A ConnectionStore in memory, keyed by grant id, plus switches to fail on purpose. */
export class InMemoryConnectionStore implements ConnectionStore {
  /** Connections by grant id. */
  readonly connections = new Map<string, Connection>();
  readonly audit: AuditEntry[] = [];
  touches = 0;
  conflictOnTouch = false;

  async create(request: { connection: Connection; grantId: string; audit: AuditEntry }): Promise<void> {
    this.connections.set(request.grantId, request.connection);
    this.audit.push(request.audit);
  }

  async recordRefusal(audit: AuditEntry): Promise<void> {
    this.audit.push(audit);
  }

  async findByGrantId(grantId: string): Promise<Connection | undefined> {
    return this.connections.get(grantId);
  }

  async list(): Promise<Connection[]> {
    return [...this.connections.values()].reverse();
  }

  async revoke(connectionId: Uuid, audit: AuditEntry): Promise<{ grantId: string } | undefined> {
    const entry = [...this.connections].find(([, connection]) => connection.id === connectionId);
    if (entry === undefined) return undefined;
    const [grantId, connection] = entry;
    if (connection.revokedAt === null) {
      this.connections.set(grantId, { ...connection, revokedAt: audit.at });
      this.audit.push(audit);
    }
    return { grantId };
  }

  async deleteHistory(endedBefore: Date, idleSince: Date): Promise<number> {
    let deleted = 0;
    for (const [grantId, c] of this.connections) {
      const ended = (c.revokedAt !== null && c.revokedAt <= endedBefore) || c.expiresAt <= endedBefore || c.lastUsedAt <= idleSince;
      if (ended && this.connections.delete(grantId)) deleted += 1;
    }
    return deleted;
  }

  async touch(connectionId: Uuid, lastUsedAt: Date): Promise<void> {
    if (this.conflictOnTouch) throw new SessionConflictError();
    this.touches += 1;
    for (const [grantId, connection] of this.connections) {
      if (connection.id === connectionId) this.connections.set(grantId, { ...connection, lastUsedAt });
    }
  }
}

/** AppTokens in memory: tokens by value, and the grants revoked so far. */
export class InMemoryAppTokens implements AppTokens {
  readonly tokens = new Map<string, AppToken>();
  readonly revoked: string[] = [];

  async find(token: string): Promise<AppToken | undefined> {
    return this.tokens.get(token);
  }

  async revokeGrant(grantId: string): Promise<void> {
    this.revoked.push(grantId);
    for (const [value, token] of this.tokens) if (token.grantId === grantId) this.tokens.delete(value);
  }
}
