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
const MAX_CONNECTIONS = 2;

/** A Drizzle database over Aurora DSQL: TLS with certificate checks, and a fresh IAM auth token for each new connection. Connects lazily. */
export function createDsqlDatabase(settings: DsqlSettings) {
  const signer = new DsqlSigner({ hostname: settings.endpoint, region: settings.region });
  const pool = new pg.Pool({
    host: settings.endpoint,
    port: 5432,
    database: 'postgres',
    user: API_DATABASE_ROLE,
    password: () => signer.getDbConnectAuthToken(),
    ssl: { rejectUnauthorized: true },
    max: MAX_CONNECTIONS,
  });
  return { db: drizzle(pool), close: () => pool.end() };
}
