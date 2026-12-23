import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Where a sign-in or audited action came from (FR-056's exception); every part may be unknown. */
const locationColumns = () => ({
  ip: text('ip'),
  country: text('country'),
  region: text('region'),
  city: text('city'),
});

/**
 * Server-side sessions (data-model.md). The cookie's key is stored only as its SHA-256 in hex: DSQL can't
 * index bytea, and the unique index on it is how a request finds its session.
 */
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  idHash: text('id_hash').notNull().unique(),
  userSub: text('user_sub').notNull(),
  role: text('role').notNull(),
  email: text('email').notNull(),
  csrfToken: text('csrf_token').notNull(),
  createdAt: time('created_at').notNull(),
  lastSeenAt: time('last_seen_at').notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
  ...locationColumns(),
});

/** The audit log; the API's role may only insert and select, and delete entries past retention through a function (FR-052, FR-053). */
export const auditEntries = pgTable('audit_entries', {
  id: uuid('id').primaryKey(),
  at: time('at').notNull(),
  actor: text('actor').notNull(),
  sessionId: uuid('session_id'),
  action: text('action').notNull(),
  outcome: text('outcome').notNull(),
  ...locationColumns(),
});

/** Apps the admin approved; permissions is a space-separated list. */
export const connections = pgTable('connections', {
  id: uuid('id').primaryKey(),
  grantId: text('grant_id').notNull().unique(),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  userSub: text('user_sub').notNull(),
  permissions: text('permissions').notNull(),
  createdAt: time('created_at').notNull(),
  lastUsedAt: time('last_used_at').notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
});

/** The OAuth server's records by kind, keyed by the hash of the ID, which can be the token itself; the payload must not hold the ID. */
export const oauthRecords = pgTable(
  'oauth_records',
  {
    kind: text('kind').notNull(),
    idHash: text('id_hash').notNull(),
    payload: text('payload').notNull(),
    grantId: text('grant_id'),
    uid: text('uid'),
    expiresAt: time('expires_at'),
    consumedAt: time('consumed_at'),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.idHash] }),
    index('oauth_records_grant_id').on(table.grantId),
    index('oauth_records_uid').on(table.uid),
    index('oauth_records_expires_at').on(table.expiresAt),
  ],
);
