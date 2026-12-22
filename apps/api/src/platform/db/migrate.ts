import { type MigrationContext, type MigrationStep, MIGRATION_STEPS } from './migrations/steps.js';

/** What the runner needs from a connection: node-postgres' Client and PGlite both fit. */
export interface MigrationClient {
  query<Row>(text: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

/** `dsql` runs DSQL-only steps and waits for asynchronous index builds; `postgres` is for local tests. */
export type MigrationDialect = 'dsql' | 'postgres';

/** SQLSTATE of "role already exists": a step that created it before its record was written. */
const DUPLICATE_OBJECT = '42710';

/** The SQLSTATE of a driver error, if it has one. */
function sqlState(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** A step that failed: names the step and keeps the original error as its cause. */
export class MigrationStepError extends Error {
  override readonly name = 'MigrationStepError';

  constructor(
    readonly stepId: string,
    cause: unknown,
  ) {
    super(`step ${stepId} failed`, { cause });
  }
}

/** The failed step's ID, then the SQLSTATE or the message of our own errors: a driver message can quote the statement. */
export function failureMessage(error: unknown): string {
  const step = error instanceof MigrationStepError ? `step ${error.stepId} ` : '';
  const cause = error instanceof MigrationStepError ? error.cause : error;
  const code = sqlState(cause);
  if (code !== undefined) return `${step}failed with code ${code}`;
  return `${step}failed: ${cause instanceof Error ? cause.message : 'unknown error'}`;
}

/** A step's statement for this dialect: plain PostgreSQL has no INDEX ASYNC. */
function statementFor(step: MigrationStep, context: MigrationContext, dialect: MigrationDialect): string {
  const sql = typeof step.sql === 'function' ? step.sql(context) : step.sql;
  return dialect === 'postgres' ? sql.replace(/\bINDEX ASYNC\b/, 'INDEX') : sql;
}

/**
 * Applies the steps not yet in `schema_migrations`, in order (FR-015, research R10). Each statement and each
 * record runs in its own transaction, as DSQL requires; a failed step stops the run and the next run starts
 * from it. Returns the IDs applied.
 */
export async function applyMigrations(
  client: MigrationClient,
  options: { dialect: MigrationDialect; context: MigrationContext; steps?: readonly MigrationStep[] },
): Promise<string[]> {
  const steps = options.steps ?? MIGRATION_STEPS;
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL)');
  const done = new Set((await client.query<{ id: string }>('SELECT id FROM schema_migrations')).rows.map((row) => row.id));
  const applied: string[] = [];
  for (const step of steps) {
    if (done.has(step.id)) continue;
    try {
      if (!(step.dsqlOnly && options.dialect === 'postgres')) await runStep(client, statementFor(step, options.context, options.dialect), options.dialect);
      if (step.index !== undefined) await requireValidIndex(client, step.index);
    } catch (error) {
      throw new MigrationStepError(step.id, error);
    }
    await client.query('INSERT INTO schema_migrations (id, applied_at) VALUES ($1, now())', [step.id]);
    applied.push(step.id);
  }
  return applied;
}

async function runStep(client: MigrationClient, statement: string, dialect: MigrationDialect): Promise<void> {
  let rows: Array<Record<string, unknown>>;
  try {
    ({ rows } = await client.query<Record<string, unknown>>(statement));
  } catch (error) {
    if (sqlState(error) === DUPLICATE_OBJECT) return;
    throw error;
  }
  // CREATE INDEX ASYNC answers with the build job's ID; the next steps may need the index, so wait for it.
  // sys.wait_for_job is a procedure: SELECT on it fails with 42809. requireValidIndex then checks the result.
  const jobId = rows[0]?.job_id;
  if (dialect === 'dsql' && typeof jobId === 'string') await client.query('CALL sys.wait_for_job($1)', [jobId]);
}

/**
 * Stops the run unless the index exists and is valid: a failed unique build leaves an invalid index that
 * `IF NOT EXISTS` would then skip for good. It has to be dropped by hand before the next run.
 */
async function requireValidIndex(client: MigrationClient, name: string): Promise<void> {
  const { rows } = await client.query<{ valid: boolean }>(
    'SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1',
    [name],
  );
  if (rows[0]?.valid !== true) {
    throw new Error(`index ${name} is missing, still building or invalid: check sys.jobs, and if its build failed drop it (DROP INDEX ${name}) and run the migrations again`);
  }
}
