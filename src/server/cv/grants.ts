import 'server-only';
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { getConfig } from '../config';
import { getDocumentClient, getTableName } from '../dynamo';

// CV grants (data-model.md): `CVGRANT#<grantId>` / `GRANT`. The smallest store the CV link needs
// until the Store layer (T015–T018, epic us3-assistant-full) takes this over.

const StoredGrant = z.object({
  /** ISO time the grant was issued. */
  issuedAt: z.string(),
  /** ISO time the grant stops working. The check uses this, not the TTL, because DynamoDB deletes late. */
  expiresAt: z.string(),
  /** Kept on purpose for possible download logging (owner decision, analysis I4); not read today. */
  visitorHash: z.string(),
  /** Epoch second DynamoDB removes the item at. */
  ttl: z.number(),
});

export type CvGrant = z.infer<typeof StoredGrant> & { grantId: string };

export interface CvGrants {
  put(grant: CvGrant): Promise<void>;
  get(grantId: string): Promise<CvGrant | null>;
}

const key = (grantId: string) => ({ PK: `CVGRANT#${grantId}`, SK: 'GRANT' });

export function dynamoCvGrants(tableName: string, client: DynamoDBDocumentClient = getDocumentClient()): CvGrants {
  return {
    async put({ grantId, ...grant }) {
      await client.send(new PutCommand({ TableName: tableName, Item: { ...key(grantId), ...grant } }));
    },
    async get(grantId) {
      const out = await client.send(new GetCommand({ TableName: tableName, Key: key(grantId) }));
      // A malformed item throws (the route then shows "link expired") rather than being trusted.
      return out.Item ? { grantId, ...StoredGrant.parse(out.Item) } : null;
    },
  };
}

export function memoryCvGrants(): CvGrants {
  const grants = new Map<string, CvGrant>();
  return {
    async put(grant) {
      grants.set(grant.grantId, { ...grant });
    },
    async get(grantId) {
      const grant = grants.get(grantId);
      return grant ? { ...grant } : null;
    },
  };
}

let grants: CvGrants | undefined;

/**
 * The process-wide grants: DynamoDB when AWS_MODE=real, in memory otherwise. This mode switch
 * (also in counters.ts) moves into getDeps() when T018 lands.
 */
export function getCvGrants(): CvGrants {
  grants ??= getConfig().AWS_MODE === 'real' ? dynamoCvGrants(getTableName()) : memoryCvGrants();
  return grants;
}
