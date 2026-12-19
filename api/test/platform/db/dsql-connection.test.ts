import { describe, expect, it, vi } from 'vitest';

const poolOptions: Array<Record<string, unknown>> = [];
let tokens = 0;

vi.mock('pg', () => ({
  default: {
    Pool: class {
      constructor(options: Record<string, unknown>) {
        poolOptions.push(options);
      }
      on() {}
      end() {}
    },
  },
}));
vi.mock('@aws-sdk/dsql-signer', () => ({
  DsqlSigner: class {
    async getDbConnectAuthToken() {
      tokens += 1;
      return `token-${tokens}`;
    }
    async getDbConnectAdminAuthToken() {
      throw new Error('the API never asks for an admin token');
    }
  },
}));

const { createDsqlDatabase } = await import('../../../src/platform/db/dsql-connection.js');

describe('createDsqlDatabase (T032)', () => {
  it('signs a fresh token as role api for every new connection, verifies TLS, and replaces connections within the hour', async () => {
    createDsqlDatabase({ endpoint: 'abc.dsql.us-east-2.on.aws', region: 'us-east-2' }, () => {});
    const options = poolOptions[0]!;
    const password = options.password as () => Promise<string>;
    expect([await password(), await password()]).toStrictEqual(['token-1', 'token-2']);
    expect(options).toMatchObject({ user: 'api', ssl: { rejectUnauthorized: true }, max: 1 });
    // DSQL closes a connection after 60 minutes; a token is checked only when a connection opens.
    expect(options.maxLifetimeSeconds as number).toBeLessThan(55 * 60);
  });
});
