import 'server-only';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { getConfig, requireConfig } from './config';

// The one table (data-model.md), shared by the counters and the CV grants. A stand-in for the
// Store layer (T015–T018, epic us3-assistant-full): getDeps() takes this over when T018 lands.

let client: DynamoDBDocumentClient | undefined;

/** One client per process, so connections are reused across requests. */
export function getDocumentClient(): DynamoDBDocumentClient {
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return client;
}

/** Only real mode calls this, so fake mode (dev, tests) runs without DYNAMO_TABLE_NAME. */
export function getTableName(): string {
  return requireConfig(getConfig(), 'DYNAMO_TABLE_NAME');
}
