import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { type MigrationClient, MigrationStepError, applyMigrations, failureMessage } from '../../../src/platform/db/migrate.js';
import { MIGRATION_STEPS, RETENTION_INTERVAL } from '../../../src/platform/db/migrations/steps.js';
import { HISTORY_RETENTION_MS } from '../../../src/auth/domain/session.js';

const CONTEXT = { apiRoleArn: 'arn:aws:iam::123456789012:role/portfolio-api/portfolio-api-server' };
const SESSION_ROW = `('00000000-0000-4000-8000-000000000001', 'hash', 'sub', 'admin', 'a@example.com', 'csrf', now(), now(), now(), NULL)`;
const AUDIT_ROW = `('00000000-0000-4000-8000-000000000002', now() - interval '40 days', 'sub', NULL, 'sign_in', 'ok')`;

let client: PGlite;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeEach(async () => {
  client = new PGlite();
  await applyMigrations(client, { dialect: 'postgres', context: CONTEXT });
}, 60_000);

/** Runs a statement as the database role `api`, as the API connects. */
async function asApi(statement: string) {
  await client.exec('SET ROLE api');
  try {
    return await client.query(statement);
  } finally {
    await client.exec('RESET ROLE');
  }
}

describe('applyMigrations', () => {
  it('records every step, and a rerun applies nothing', async () => {
    const recorded = (await client.query<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id')).rows.map((row) => row.id);
    expect(recorded).toStrictEqual(MIGRATION_STEPS.map((step) => step.id));
    expect(await applyMigrations(client, { dialect: 'postgres', context: CONTEXT })).toStrictEqual([]);
  });

  it('carries on when a step ran but its record was lost', async () => {
    await client.exec("DELETE FROM schema_migrations WHERE id IN ('0001_create_sessions', '0004_create_api_role', '0009_create_delete_expired_audit_entries')");
    expect(await applyMigrations(client, { dialect: 'postgres', context: CONTEXT })).toStrictEqual([
      '0001_create_sessions',
      '0004_create_api_role',
      '0009_create_delete_expired_audit_entries',
    ]);
  });

  it('stops, without recording the step, when an index step leaves no valid index', async () => {
    const broken = { id: '9999_broken_index', sql: 'SELECT 1', index: 'no_such_index' };
    const failure = await applyMigrations(client, { dialect: 'postgres', context: CONTEXT, steps: [broken] }).catch((error: unknown) => error);
    expect(failureMessage(failure)).toMatch(/^step 9999_broken_index failed: index no_such_index is missing/);
    expect((await client.query("SELECT id FROM schema_migrations WHERE id = '9999_broken_index'")).rows).toHaveLength(0);
  });

  it('keeps the database’s retention period equal to the API’s', () => {
    expect(RETENTION_INTERVAL).toBe(`${HISTORY_RETENTION_MS / 86_400_000} days`);
  });

  it('refuses an API role ARN that is not one, before running anything for it', async () => {
    const mapping = MIGRATION_STEPS.find((step) => step.id === '0005_map_api_role_to_iam')!;
    expect(() => (mapping.sql as (context: typeof CONTEXT) => string)({ apiRoleArn: "arn:aws:iam::123456789012:role/x'; DROP TABLE sessions; --" })).toThrow();
  });
});

describe('the api role (FR-052, SR-14)', () => {
  it('reads and writes sessions', async () => {
    await asApi(`INSERT INTO sessions (id, id_hash, user_sub, role, email, csrf_token, created_at, last_seen_at, expires_at, revoked_at) VALUES ${SESSION_ROW}`);
    await asApi("UPDATE sessions SET revoked_at = now()");
    await asApi('DELETE FROM sessions');
  });

  it('may insert and read audit entries, but never update or delete them', async () => {
    await asApi(`INSERT INTO audit_entries (id, at, actor, session_id, action, outcome) VALUES ${AUDIT_ROW}`);
    expect((await asApi('SELECT * FROM audit_entries')).rows).toHaveLength(1);
    await expect(asApi("UPDATE audit_entries SET outcome = 'replaced'")).rejects.toMatchObject({ code: '42501' });
    await expect(asApi('DELETE FROM audit_entries')).rejects.toMatchObject({ code: '42501' });
  });

  it('removes audit entries only through the retention function', async () => {
    await asApi(`INSERT INTO audit_entries (id, at, actor, session_id, action, outcome) VALUES ${AUDIT_ROW}`);
    expect((await asApi("SELECT count(*)::integer AS deleted FROM delete_expired_audit_entries(now(), 1000)")).rows).toStrictEqual([{ deleted: 1 }]);
  });

  it('reads, writes and deletes connections and OAuth records', async () => {
    await asApi("INSERT INTO connections VALUES ('00000000-0000-4000-8000-000000000003', 'grant', 'client', 'Claude Code', 'sub', 'kanban:read', now(), now(), now(), NULL)");
    await asApi("INSERT INTO oauth_records (kind, id_hash, payload, grant_id) VALUES ('AccessToken', 'hash', '{}', 'grant')");
    await asApi("UPDATE oauth_records SET consumed_at = now() WHERE grant_id = 'grant'");
    await asApi('UPDATE connections SET revoked_at = now()');
    await asApi("DELETE FROM oauth_records WHERE grant_id = 'grant'");
    await asApi('DELETE FROM connections');
  });

  it('cannot change the schema or the migrations record', async () => {
    await expect(asApi('CREATE TABLE extra (id uuid)')).rejects.toMatchObject({ code: '42501' });
    await expect(asApi('DROP TABLE audit_entries')).rejects.toMatchObject({ code: '42501' });
    await expect(asApi("INSERT INTO schema_migrations VALUES ('x', now())")).rejects.toMatchObject({ code: '42501' });
  });
});

/** A DSQL stand-in that answers CREATE INDEX ASYNC with this job ID (none for an index that exists) and records every query. */
function dsqlStandIn(jobId?: string): { client: MigrationClient; queries: Array<[string, unknown[] | undefined]> } {
  const queries: Array<[string, unknown[] | undefined]> = [];
  const client: MigrationClient = {
    query: async <Row>(text: string, params?: unknown[]) => {
      queries.push([text, params]);
      if (text.startsWith('CREATE UNIQUE INDEX ASYNC')) return { rows: (jobId === undefined ? [] : [{ job_id: jobId }]) as Row[] };
      if (text.includes('indisvalid')) return { rows: [{ valid: true }] as Row[] };
      return { rows: [] as Row[] };
    },
  };
  return { client, queries };
}

describe('applyMigrations on DSQL', () => {
  const indexStep = { id: '0002_index', sql: 'CREATE UNIQUE INDEX ASYNC IF NOT EXISTS i ON t (c)', index: 'i' };

  it('waits for an index build with CALL, since sys.wait_for_job is a procedure', async () => {
    const { client, queries } = dsqlStandIn('jh2gbtx4mzhgfkbimtgwn5j45y');
    expect(await applyMigrations(client, { dialect: 'dsql', context: CONTEXT, steps: [indexStep] })).toStrictEqual(['0002_index']);
    expect(queries).toContainEqual(['CALL sys.wait_for_job($1)', ['jh2gbtx4mzhgfkbimtgwn5j45y']]);
  });

  it('records an index that already exists without waiting, once it is valid (a rerun)', async () => {
    const { client, queries } = dsqlStandIn();
    expect(await applyMigrations(client, { dialect: 'dsql', context: CONTEXT, steps: [indexStep] })).toStrictEqual(['0002_index']);
    expect(queries.some(([text]) => text.startsWith('CALL'))).toBe(false);
  });

  it('names the step a database error stopped at, by its SQLSTATE only', async () => {
    const driverError = Object.assign(new Error('"sys.wait_for_job" is a procedure'), { code: '42809' });
    const client: MigrationClient = {
      query: async <Row>(text: string) => {
        if (text.startsWith('CALL')) throw driverError;
        return dsqlStandIn('jh2gbtx4mzhgfkbimtgwn5j45y').client.query<Row>(text);
      },
    };
    const failure = await applyMigrations(client, { dialect: 'dsql', context: CONTEXT, steps: [indexStep] }).catch((error: unknown) => error);
    expect(failureMessage(failure)).toBe('step 0002_index failed with code 42809');
  });

  it('reports our own errors by message, and a driver error outside a step by SQLSTATE', () => {
    expect(failureMessage(new MigrationStepError('0003_x', new Error('index i is missing')))).toBe('step 0003_x failed: index i is missing');
    expect(failureMessage(new MigrationStepError('0003_x', null))).toBe('step 0003_x failed: unknown error');
    expect(failureMessage(Object.assign(new Error('password authentication failed'), { code: '28P01' }))).toBe('failed with code 28P01');
  });
});
