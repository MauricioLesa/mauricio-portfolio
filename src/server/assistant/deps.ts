import 'server-only';
import { getChatModel } from './getModel';
import type { AssistantDeps } from './chat';
import { getConfig, requireConfig } from '../config';
import { dynamoCounters, memoryCounters, type Counters } from '../limits/counters';
import { limitsFromConfig } from '../limits/limits';
import { getPublicEmail } from '../content';

// T018-style wiring for the assistant: real DynamoDB counters when AWS_MODE=real, in-memory otherwise.
let counters: Counters | undefined;

export async function getAssistantDeps(): Promise<AssistantDeps> {
  const config = getConfig();
  counters ??=
    config.AWS_MODE === 'real' ? dynamoCounters(requireConfig(config, 'DYNAMO_TABLE_NAME')) : memoryCounters();
  return {
    model: await getChatModel(),
    modelId: config.CHAT_MODEL_ID ?? 'fake',
    counters,
    limits: limitsFromConfig(config),
    publicEmail: await getPublicEmail(),
  };
}
