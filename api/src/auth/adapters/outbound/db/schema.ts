import { customType, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// node-postgres returns a Buffer and PGlite a Uint8Array; both become a Buffer.
const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({ dataType: () => 'bytea', fromDriver: (value) => Buffer.from(value) });
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Server-side sessions (data-model.md); the cookie's key is stored only as its SHA-256 hash. */
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  idHash: bytea('id_hash').notNull().unique(),
  userSub: text('user_sub').notNull(),
  role: text('role').notNull(),
  email: text('email').notNull(),
  refreshTokenEnc: bytea('refresh_token_enc').notNull(),
  csrfToken: text('csrf_token').notNull(),
  createdAt: time('created_at').notNull(),
  lastSeenAt: time('last_seen_at').notNull(),
  roleConfirmedAt: time('role_confirmed_at').notNull(),
  refreshingUntil: time('refreshing_until'),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
});

/** Append-only audit log; the API's role may only insert and select (FR-052, FR-053). */
export const auditEntries = pgTable('audit_entries', {
  id: uuid('id').primaryKey(),
  at: time('at').notNull(),
  actor: text('actor').notNull(),
  sessionId: uuid('session_id'),
  action: text('action').notNull(),
  outcome: text('outcome').notNull(),
});
