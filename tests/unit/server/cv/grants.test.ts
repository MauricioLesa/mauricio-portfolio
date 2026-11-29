import { describe, expect, it, vi } from 'vitest';
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { dynamoCvGrants, type CvGrant } from '@/server/cv/grants';

const grant: CvGrant = {
  grantId: 'a'.repeat(32),
  issuedAt: '2026-11-29T14:00:00.000Z',
  expiresAt: '2026-11-29T14:05:00.000Z',
  visitorHash: 'h',
  ttl: 1_795_000_000,
};

function fakeClient(item?: Record<string, unknown>) {
  const send = vi.fn<(command: PutCommand | GetCommand) => Promise<{ Item?: Record<string, unknown> }>>(async () => ({
    Item: item,
  }));
  return { client: { send } as unknown as DynamoDBDocumentClient, send };
}

describe('dynamoCvGrants', () => {
  it('puts the grant at CVGRANT#<grantId> / GRANT with its TTL', async () => {
    const { client, send } = fakeClient();
    await dynamoCvGrants('Portfolio', client).put(grant);
    const command = send.mock.calls[0]![0];
    expect(command).toBeInstanceOf(PutCommand);
    expect(command.input).toEqual({
      TableName: 'Portfolio',
      Item: {
        PK: `CVGRANT#${grant.grantId}`,
        SK: 'GRANT',
        issuedAt: grant.issuedAt,
        expiresAt: grant.expiresAt,
        visitorHash: 'h',
        ttl: grant.ttl,
      },
    });
  });

  it('gets a grant by its key, or null when there is none', async () => {
    const { grantId, ...attributes } = grant;
    const found = fakeClient({ PK: `CVGRANT#${grantId}`, SK: 'GRANT', ...attributes });
    expect(await dynamoCvGrants('Portfolio', found.client).get(grant.grantId)).toEqual(grant);
    expect(found.send.mock.calls[0]![0].input).toEqual({
      TableName: 'Portfolio',
      Key: { PK: `CVGRANT#${grant.grantId}`, SK: 'GRANT' },
    });

    expect(await dynamoCvGrants('Portfolio', fakeClient().client).get(grant.grantId)).toBeNull();
  });

  it('rejects a stored item that is missing fields instead of trusting it', async () => {
    const broken = fakeClient({ PK: `CVGRANT#${grant.grantId}`, SK: 'GRANT', issuedAt: grant.issuedAt });
    await expect(dynamoCvGrants('Portfolio', broken.client).get(grant.grantId)).rejects.toThrow();
  });
});
