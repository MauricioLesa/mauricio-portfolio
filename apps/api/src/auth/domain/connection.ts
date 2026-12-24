import type { Uuid } from '../../shared/domain/ids.js';
import { AGENT_PERMISSIONS, type Permission } from './permissions.js';

const DAY_MS = 24 * 60 * 60_000;

/** A connection ends after this long without use. */
export const CONNECTION_IDLE_TIMEOUT_MS = 30 * DAY_MS;
/** A connection ends this long after approval, whatever the activity. */
export const CONNECTION_ABSOLUTE_LIFETIME_MS = 90 * DAY_MS;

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

/** True when the permission was granted and is still one an agent may hold. */
export function connectionHolds(connection: Connection, permission: Permission): boolean {
  return connection.permissions.includes(permission) && AGENT_PERMISSIONS.includes(permission);
}
