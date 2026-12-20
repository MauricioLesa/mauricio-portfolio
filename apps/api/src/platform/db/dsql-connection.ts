import { DsqlSigner } from '@aws-sdk/dsql-signer';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

/** Where the cluster is; the API connects as the database role `api` with IAM tokens (research R10). */
export interface DsqlSettings {
  readonly endpoint: string;
  readonly region: string;
}

/** The database role the API's IAM role is mapped to. */
const API_DATABASE_ROLE = 'api';
/** One connection per Lambda instance, replaced before DSQL's 60-minute connection limit (research R10). */
const MAX_CONNECTIONS = 1;
const MAX_CONNECTION_LIFETIME_SECONDS = 50 * 60;

/**
 * A Drizzle database over Aurora DSQL: TLS with certificate checks, and a fresh IAM auth token for each new
 * connection. Connects lazily. `onIdleError` receives only the SQLSTATE or error code of a dropped idle
 * connection, which would otherwise crash the process.
 */
export function createDsqlDatabase(settings: DsqlSettings, onIdleError: (code: string) => void) {
  const signer = new DsqlSigner({ hostname: settings.endpoint, region: settings.region });
  const pool = new pg.Pool({
    host: settings.endpoint,
    port: 5432,
    database: 'postgres',
    user: API_DATABASE_ROLE,
    password: () => signer.getDbConnectAuthToken(),
    ssl: { rejectUnauthorized: true },
    max: MAX_CONNECTIONS,
    maxLifetimeSeconds: MAX_CONNECTION_LIFETIME_SECONDS,
  });
  pool.on('error', (error: Error & { code?: string }) => onIdleError(error.code ?? 'unknown'));
  return { db: drizzle(pool), close: () => pool.end() };
}
