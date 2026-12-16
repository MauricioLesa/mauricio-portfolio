-- Sessions and the audit log (specs/002-admin-dashboard data-model.md). Plain PostgreSQL as tested
-- locally; on Aurora DSQL the unique index must be created with CREATE UNIQUE INDEX ASYNC, which the
-- migration runner (not built yet) has to handle. Not yet run against DSQL.
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  id_hash bytea NOT NULL,
  user_sub text NOT NULL,
  role text NOT NULL,
  email text NOT NULL,
  refresh_token_enc bytea NOT NULL,
  csrf_token text NOT NULL,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  role_confirmed_at timestamptz NOT NULL,
  refreshing_until timestamptz,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE UNIQUE INDEX sessions_id_hash_unique ON sessions (id_hash);

CREATE TABLE audit_entries (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  actor text NOT NULL,
  session_id uuid,
  action text NOT NULL,
  outcome text NOT NULL
);
