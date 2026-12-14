import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicChatModel } from './anthropicModel';
import { FakeChatModel, fakeMessage, text } from './fakeModel';
import type { ChatModel } from './model';
import { NOT_LISTED_PHRASE } from './notListedPhrase';
import { getConfig, requireConfig } from '../config';
import { getPublicEmail } from '../content';
import { readSecureParameter } from '../secrets';

// The provider switch: "the interface made the provider a config choice".
//   CHAT_PROVIDER=anthropic  key from ANTHROPIC_API_KEY (local) or SSM SecureString (Lambda)
//   CHAT_PROVIDER=fake       a canned answer, no network, no cost (default for dev and CI)
// Bedrock (T074) plugs in here as a third case once AWS Support lifts the account block.

let cached: Promise<ChatModel> | undefined;

export function getChatModel(): Promise<ChatModel> {
  cached ??= build();
  return cached;
}

async function build(): Promise<ChatModel> {
  const config = getConfig();
  switch (config.CHAT_PROVIDER) {
    case 'anthropic': {
      const model = requireConfig(config, 'CHAT_MODEL_ID');
      const effort = requireConfig(config, 'CHAT_EFFORT');
      // In Lambda the key comes from SSM, read once per container: the built model is cached above.
      const apiKey =
        config.ANTHROPIC_API_KEY ?? (await readSecureParameter(requireConfig(config, 'ANTHROPIC_KEY_PARAM')));
      return new AnthropicChatModel(new Anthropic({ apiKey, maxRetries: 1 }), model, effort);
    }
    case 'fake': {
      // Shows the live answer's form for an unlisted item, so the offline chat shows the email link.
      const publicEmail = await getPublicEmail();
      const demoAnswer =
        'This is the offline demo model, so it gives one fixed reply; the live assistant uses Claude Haiku. ' +
        `For an item that isn't in his content, the live answer reads: "<item> ${NOT_LISTED_PHRASE}. ` +
        `You can ask Mauricio directly at ${publicEmail}."`;
      return new FakeChatModel(Array.from({ length: 1000 }, () => fakeMessage([text(demoAnswer)], 'end_turn')));
    }
  }
}
