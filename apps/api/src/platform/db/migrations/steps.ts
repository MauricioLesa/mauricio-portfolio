/**
 * The schema, as ordered migration steps for Aurora DSQL (research R10, data-model.md). Each step is one
 * statement, because DSQL runs one DDL statement per transaction and never DDL with DML. Steps are
 * written to be safe to run again (IF NOT EXISTS, OR REPLACE, GRANT), since a step can succeed and its
 * `schema_migrations` record then fail. No SERIAL or sequences (UUID keys) and no triggers.
 */

/** What a step's SQL may depend on. */
export interface MigrationContext {
  /** The API function's IAM role, which the database role `api` is mapped to. */
  readonly apiRoleArn: string;
}

export interface MigrationStep {
  readonly id: string;
  readonly sql: string | ((context: MigrationContext) => string);
  /** The index a `CREATE INDEX ASYNC` step builds; the runner checks it is valid before recording the step. */
  readonly index?: string;
  /** DSQL syntax with no PostgreSQL equivalent; skipped (and recorded) on plain PostgreSQL. */
  readonly dsqlOnly?: boolean;
}

/** The database role the API connects as (dsql-connection.ts imports it). */
export const API_DATABASE_ROLE = 'api';

/** Ended sessions and audit entries are kept this long (FR-056); the database enforces it for audit entries. */
export const RETENTION_INTERVAL = '30 days';

/** Rows one cleanup statement deletes at most; DSQL allows 3,000 changed rows per transaction. */
export const MAX_ROWS_PER_DELETE = 1000;

/** An IAM role ARN; checked before it is written into the mapping statement, so it can't carry SQL. */
export const IAM_ROLE_ARN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;

const locationColumns = 'ip text, country text, region text, city text';

export const MIGRATION_STEPS: readonly MigrationStep[] = [
  {
    id: '0001_create_sessions',
    sql: `CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  id_hash text NOT NULL,
  user_sub text NOT NULL,
  role text NOT NULL,
  email text NOT NULL,
  csrf_token text NOT NULL,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ${locationColumns}
)`,
  },
  // DSQL builds every index asynchronously; the runner waits for the job before going on.
  {
    id: '0002_create_sessions_id_hash_index',
    sql: 'CREATE UNIQUE INDEX ASYNC IF NOT EXISTS sessions_id_hash_unique ON sessions (id_hash)',
    index: 'sessions_id_hash_unique',
  },
  {
    id: '0003_create_audit_entries',
    sql: `CREATE TABLE IF NOT EXISTS audit_entries (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  actor text NOT NULL,
  session_id uuid,
  action text NOT NULL,
  outcome text NOT NULL,
  ${locationColumns}
)`,
  },
  // PostgreSQL has no CREATE ROLE IF NOT EXISTS; the runner treats "already exists" as done.
  { id: '0004_create_api_role', sql: `CREATE ROLE ${API_DATABASE_ROLE} WITH LOGIN` },
  {
    id: '0005_map_api_role_to_iam',
    dsqlOnly: true,
    sql: ({ apiRoleArn }) => {
      if (!IAM_ROLE_ARN.test(apiRoleArn)) throw new Error('apiRoleArn is not an IAM role ARN');
      return `AWS IAM GRANT ${API_DATABASE_ROLE} TO '${apiRoleArn}'`;
    },
  },
  // No 0006: DSQL refuses grants on schema public, a system entity (0A000). Every role already has USAGE on it,
  // as in PostgreSQL, and only admin may create objects there. IDs are never reused, so 0006 stays unused.
  { id: '0007_grant_sessions', sql: `GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO ${API_DATABASE_ROLE}` },
  // Append-only for the API (SR-14): no UPDATE and no DELETE on audit entries.
  { id: '0008_grant_audit_entries', sql: `GRANT SELECT, INSERT ON audit_entries TO ${API_DATABASE_ROLE}` },
  // The only way the API removes audit entries: past retention by the database's own clock, whatever cutoff it passes.
  // LANGUAGE sql, which every DSQL source supports (plpgsql is not); it returns the deleted IDs for the caller to count.
  {
    id: '0009_create_delete_expired_audit_entries',
    sql: `CREATE OR REPLACE FUNCTION delete_expired_audit_entries(cutoff timestamptz, max_rows integer)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM audit_entries WHERE id IN (
    SELECT id FROM audit_entries
    WHERE at <= LEAST(cutoff, now() - interval '${RETENTION_INTERVAL}')
    LIMIT LEAST(GREATEST(max_rows, 0), ${MAX_ROWS_PER_DELETE})
  )
  RETURNING id
$$`,
  },
  { id: '0010_revoke_delete_function_from_public', sql: 'REVOKE ALL ON FUNCTION delete_expired_audit_entries(timestamptz, integer) FROM PUBLIC' },
  {
    id: '0011_grant_delete_function',
    sql: `GRANT EXECUTE ON FUNCTION delete_expired_audit_entries(timestamptz, integer) TO ${API_DATABASE_ROLE}`,
  },
  // Apps the admin approved; permissions is a space-separated list, since DSQL has no array columns.
  {
    id: '0012_create_connections',
    sql: `CREATE TABLE IF NOT EXISTS connections (
  id uuid PRIMARY KEY,
  grant_id text NOT NULL,
  client_id text NOT NULL,
  client_name text NOT NULL,
  user_sub text NOT NULL,
  permissions text NOT NULL,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
)`,
  },
  {
    id: '0013_create_connections_grant_id_index',
    sql: 'CREATE UNIQUE INDEX ASYNC IF NOT EXISTS connections_grant_id_unique ON connections (grant_id)',
    index: 'connections_grant_id_unique',
  },
  // The OAuth server's records (codes, tokens, grants). An ID can be the token itself, so the key holds only its hash
  // and the adapter must leave the ID out of the stored payload.
  {
    id: '0014_create_oauth_records',
    sql: `CREATE TABLE IF NOT EXISTS oauth_records (
  kind text NOT NULL,
  id_hash text NOT NULL,
  payload text NOT NULL,
  grant_id text,
  uid text,
  expires_at timestamptz,
  consumed_at timestamptz,
  PRIMARY KEY (kind, id_hash)
)`,
  },
  {
    id: '0015_create_oauth_records_grant_id_index',
    sql: 'CREATE INDEX ASYNC IF NOT EXISTS oauth_records_grant_id ON oauth_records (grant_id)',
    index: 'oauth_records_grant_id',
  },
  {
    id: '0016_create_oauth_records_uid_index',
    sql: 'CREATE INDEX ASYNC IF NOT EXISTS oauth_records_uid ON oauth_records (uid)',
    index: 'oauth_records_uid',
  },
  {
    id: '0017_create_oauth_records_expires_at_index',
    sql: 'CREATE INDEX ASYNC IF NOT EXISTS oauth_records_expires_at ON oauth_records (expires_at)',
    index: 'oauth_records_expires_at',
  },
  // DELETE on connections is meant for a history cleanup, as for sessions.
  { id: '0018_grant_connections', sql: `GRANT SELECT, INSERT, UPDATE, DELETE ON connections TO ${API_DATABASE_ROLE}` },
  { id: '0019_grant_oauth_records', sql: `GRANT SELECT, INSERT, UPDATE, DELETE ON oauth_records TO ${API_DATABASE_ROLE}` },
];
