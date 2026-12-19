/**
 * The migration job's entry point (T033, T034): `node dist/platform/db/migrate-cli.js`, run by the Deploy API
 * workflow's migrate job with the migration role, never by the API at request time. Connects as the DSQL
 * `admin` role with an IAM token (dsql:DbConnectAdmin). Settings: DSQL_ENDPOINT, AWS_REGION, API_ROLE_ARN.
 */
import { DsqlSigner } from '@aws-sdk/dsql-signer';
import pg from 'pg';
import { applyMigrations } from './migrate.js';
import { IAM_ROLE_ARN } from './migrations/steps.js';

/** A required setting; names it, never prints a value. */
function setting(name: string, pattern: RegExp): string {
  const value = process.env[name];
  if (value === undefined || !pattern.test(value)) throw new Error(`${name} is missing or invalid`);
  return value;
}

async function main(): Promise<void> {
  const endpoint = setting('DSQL_ENDPOINT', /^[a-z0-9]+\.dsql\.[a-z0-9-]+\.on\.aws$/);
  const region = setting('AWS_REGION', /^[a-z]{2}(-[a-z]+)+-\d$/);
  const apiRoleArn = setting('API_ROLE_ARN', IAM_ROLE_ARN);
  const signer = new DsqlSigner({ hostname: endpoint, region });
  const client = new pg.Client({
    host: endpoint,
    port: 5432,
    database: 'postgres',
    user: 'admin',
    password: await signer.getDbConnectAdminAuthToken(),
    ssl: { rejectUnauthorized: true },
  });
  await client.connect();
  try {
    const applied = await applyMigrations(client, { dialect: 'dsql', context: { apiRoleArn } });
    console.log(applied.length === 0 ? 'migrate: nothing to apply' : `migrate: applied ${applied.join(', ')}`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  // Only the SQLSTATE or the message of our own errors: a driver message can quote the statement.
  const code = (error as { code?: unknown } | null)?.code;
  console.error(typeof code === 'string' ? `migrate: failed with code ${code}` : `migrate: ${(error as Error).message}`);
  process.exit(1);
});
