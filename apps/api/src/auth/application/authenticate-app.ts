import type { Clock } from '../../shared/application/ports/clock.js';
import { type Connection, connectionHolds, connectionState, isLastUsedSaveDue } from '../domain/connection.js';
import type { Permission } from '../domain/permissions.js';
import type { AppTokens } from './ports/app-tokens.js';
import type { ConnectionStore } from './ports/connection-store.js';
import { SessionConflictError } from './ports/session-store.js';

/** The outcome of checking an app's access token: 401 for anything but a usable token, 403 when the permission is missing. */
export type AppAuthenticationResult =
  | { ok: true; connection: Connection }
  | { ok: false; status: 'unauthenticated'; reason: 'unknown_token' | 'wrong_audience' | 'no_connection' | 'connection_ended' }
  | { ok: false; status: 'forbidden'; reason: 'insufficient_scope' };

/** Checks an app's bearer token against the OAuth server and the connection the admin approved. */
export class AuthenticateApp {
  constructor(
    private readonly tokens: AppTokens,
    private readonly connections: ConnectionStore,
    private readonly clock: Clock,
    private readonly resource: string,
  ) {}

  /** A live token for this resource, an active connection, then the permission in both the token and the connection. */
  async execute(request: { token: string; requires: Permission }): Promise<AppAuthenticationResult> {
    const token = await this.tokens.find(request.token);
    if (token === undefined) return { ok: false, status: 'unauthenticated', reason: 'unknown_token' };
    if (token.audience !== this.resource) return { ok: false, status: 'unauthenticated', reason: 'wrong_audience' };
    const connection = await this.connections.findByGrantId(token.grantId);
    if (connection === undefined) return { ok: false, status: 'unauthenticated', reason: 'no_connection' };
    const now = this.clock.now();
    // Revoking marks the connection first, so a token whose grant is still there is refused here.
    if (connectionState(connection, now) !== 'active') return { ok: false, status: 'unauthenticated', reason: 'connection_ended' };
    if (!token.scopes.includes(request.requires) || !connectionHolds(connection, request.requires)) {
      return { ok: false, status: 'forbidden', reason: 'insufficient_scope' };
    }
    // Only a request the app may make counts as use, so a refused one does not extend the idle timeout.
    if (isLastUsedSaveDue(connection, now)) await this.saveLastUsed(connection, now);
    return { ok: true, connection };
  }

  /** Saves last use; on a conflict another request already moved it, so the conflict is ignored. */
  private async saveLastUsed(connection: Connection, now: Date): Promise<void> {
    try {
      await this.connections.touch(connection.id, now);
    } catch (error) {
      if (!(error instanceof SessionConflictError)) throw error;
    }
  }
}
