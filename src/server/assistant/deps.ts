import 'server-only';
import { getChatModel } from './getModel';
import type { AssistantDeps } from './chat';
import { getConfig } from '../config';
import { getCounters } from '../limits/counters';
import { limitsFromConfig } from '../limits/limits';
import { getPublicEmail } from '../content';

// The assistant's dependencies. The counters are the process-wide ones (getCounters), shared with
// the CV limit; getDeps() replaces this wiring when T018 lands.
export async function getAssistantDeps(): Promise<AssistantDeps> {
  const config = getConfig();
  return {
    model: await getChatModel(),
    modelId: config.CHAT_MODEL_ID ?? 'fake',
    counters: getCounters(),
    limits: limitsFromConfig(config),
    publicEmail: await getPublicEmail(),
  };
}
