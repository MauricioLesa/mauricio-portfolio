import 'server-only';
import { getChatModel } from './getModel';
import type { AssistantDeps } from './chat';
import { FAKE_MODEL_ID } from './fakeModelId';
import { getConfig, isFakeChat, requireConfig } from '../config';
import { getCounters } from '../limits/counters';
import { limitsFromConfig } from '../limits/limits';
import { getPublicEmail } from '../content';

// The assistant's dependencies. The counters are the process-wide ones (getCounters), shared with
// the CV limit; getDeps() replaces this wiring when T018 lands.
export async function getAssistantDeps(): Promise<AssistantDeps> {
  const config = getConfig();
  return {
    model: await getChatModel(),
    // Only the fake provider reports FAKE_MODEL_ID, the one id priced at zero: a real provider
    // always reports CHAT_MODEL_ID, which getChatModel already requires.
    modelId: isFakeChat(config) ? FAKE_MODEL_ID : requireConfig(config, 'CHAT_MODEL_ID'),
    counters: getCounters(),
    limits: limitsFromConfig(config),
    publicEmail: await getPublicEmail(),
  };
}
