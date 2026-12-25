import type { Uuid } from '../../shared/domain/ids.js';
import { AGENT_PERMISSIONS, type Permission } from './permissions.js';
import { HISTORY_RETENTION_MS } from './session.js';

const DAY_MS = 24 * 60 * 60_000;

/** A connection ends after this long without use. */
export const CONNECTION_IDLE_TIMEOUT_MS = 30 * DAY_MS;
/** A connection ends this long after approval, whatever the activity. */
export const CONNECTION_ABSOLUTE_LIFETIME_MS = 90 * DAY_MS;

/** Last use is saved at most this often, so a busy app does not write on every request. */
export const LAST_USED_SAVE_INTERVAL_MS = 5 * 60_000;

/** One app, such as an MCP client, that the admin approved to act with the listed permissions. */
export interface Connection {
  readonly id: Uuid;
  readonly clientId: string;
  readonly clientName: string;
  readonly userSub: string;
  readonly permissions: readonly Permission[];
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

/** Whether a connection can be used, and if not, why. */
export type ConnectionState = 'active' | 'revoked' | 'idle_expired' | 'absolute_expired';

/** A new connection approved now, used now, ending after the absolute lifetime. */
export function newConnection(fields: Pick<Connection, 'id' | 'clientId' | 'clientName' | 'userSub' | 'permissions'>, now: Date): Connection {
  return {
    ...fields,
    createdAt: now,
    lastUsedAt: now,
    expiresAt: new Date(now.getTime() + CONNECTION_ABSOLUTE_LIFETIME_MS),
    revokedAt: null,
  };
}

/** Applies the revocation, absolute and idle rules, in that order. */
export function connectionState(connection: Connection, now: Date): ConnectionState {
  if (connection.revokedAt !== null) return 'revoked';
  if (now.getTime() >= connection.expiresAt.getTime()) return 'absolute_expired';
  if (now.getTime() >= connection.lastUsedAt.getTime() + CONNECTION_IDLE_TIMEOUT_MS) return 'idle_expired';
  return 'active';
}

/** True when last use is at least one save interval old, so this request saves it again. */
export function isLastUsedSaveDue(connection: Connection, now: Date): boolean {
  return now.getTime() >= connection.lastUsedAt.getTime() + LAST_USED_SAVE_INTERVAL_MS;
}

/** When the connection ends if it is not used again: its absolute end, or the idle timeout after its last use. */
export function connectionEndsAt(connection: Connection): Date {
  return new Date(Math.min(connection.expiresAt.getTime(), connection.lastUsedAt.getTime() + CONNECTION_IDLE_TIMEOUT_MS));
}

/**
 * The cutoffs of connection cleanup, with the sessions' retention: connections that ended at or before `endedBefore`
 * go. An idle one ended an idle timeout after its last use, so it ended before the cutoff when last used at or before `idleSince`.
 */
export function connectionHistoryCutoff(now: Date): { endedBefore: Date; idleSince: Date } {
  const endedBefore = new Date(now.getTime() - HISTORY_RETENTION_MS);
  return { endedBefore, idleSince: new Date(endedBefore.getTime() - CONNECTION_IDLE_TIMEOUT_MS) };
}

/** True when the permission was granted and is still one an agent may hold. */
export function connectionHolds(connection: Connection, permission: Permission): boolean {
  return connection.permissions.includes(permission) && AGENT_PERMISSIONS.includes(permission);
}
