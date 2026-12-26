import type { Clock } from '../../shared/application/ports/clock.js';
import type { Uuid } from '../../shared/domain/ids.js';
import { auditEntry } from '../domain/audit-entry.js';
import type { ClientLocation } from '../domain/client-location.js';
import { connectionEndsAt, connectionState, type ConnectionState } from '../domain/connection.js';
import type { Permission } from '../domain/permissions.js';
import type { Session } from '../domain/session.js';
import type { AppTokens } from './ports/app-tokens.js';
import type { ConnectionStore } from './ports/connection-store.js';

/** One row of the admin's list of connected apps. */
export interface ConnectionView {
  id: Uuid;
  clientName: string;
  permissions: readonly Permission[];
  createdAt: Date;
  lastUsedAt: Date;
  /** When it ended, or when it will end if it is not used again. */
  endsAt: Date;
  state: ConnectionState;
}

/** Lists the apps the admin connected, and revokes one. */
export class ManageConnections {
  constructor(
    private readonly connections: ConnectionStore,
    private readonly tokens: AppTokens,
    private readonly clock: Clock,
  ) {}

  /** Every stored connection with its state now. */
  async list(): Promise<ConnectionView[]> {
    const now = this.clock.now();
    return (await this.connections.list()).map((connection) => ({
      id: connection.id,
      clientName: connection.clientName,
      permissions: connection.permissions,
      createdAt: connection.createdAt,
      lastUsedAt: connection.lastUsedAt,
      endsAt: connection.revokedAt ?? connectionEndsAt(connection),
      state: connectionState(connection, now),
    }));
  }

  /**
   * Marks the connection revoked with its audit row first, which already blocks the app at the guard, then deletes
   * the grant and its tokens. Revoking again is harmless and retries the deletion.
   */
  async revoke(request: { id: Uuid; session: Pick<Session, 'id' | 'userSub'>; location: ClientLocation }): Promise<'revoked' | 'not_found'> {
    const revoked = await this.connections.revoke(request.id, auditEntry('connection_revoked', request.session, 'ok', this.clock.now(), request.location));
    if (revoked === undefined) return 'not_found';
    await this.tokens.revokeGrant(revoked.grantId);
    return 'revoked';
  }
}
