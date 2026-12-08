import { describe, expect, it, vi } from 'vitest';
import { FAKE_MODEL_ID } from '@/server/assistant/fakeModelId';

// The model id decides the price (pricing.ts), and FAKE_MODEL_ID is priced at zero, so only the
// fake provider may report it. Config is mocked per test; the model and the email are stubbed so
// no provider client is built and no content is read.
const env = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock('@/server/config', async (importActual) => {
  const actual = await importActual<typeof import('@/server/config')>();
  return { ...actual, getConfig: () => actual.parseConfig(env.value) };
});
vi.mock('@/server/assistant/getModel', () => ({ getChatModel: async () => ({ create: async () => undefined }) }));
vi.mock('@/server/content', () => ({ getPublicEmail: async () => 'someone@example.com' }));

const { getAssistantDeps } = await import('@/server/assistant/deps');

describe('getAssistantDeps', () => {
  it('reports the configured model id for a real provider, never the zero-priced fake id', async () => {
    env.value = {
      CHAT_PROVIDER: 'anthropic',
      CHAT_MODEL_ID: 'claude-haiku-5-5',
      SPEND_CAP_DAILY_USD: '1',
      SPEND_CAP_MONTHLY_USD: '10',
    };
    const deps = await getAssistantDeps();
    expect(deps.modelId).toBe('claude-haiku-5-5');
    expect(deps.modelId).not.toBe(FAKE_MODEL_ID);
  });

  it('reports the fake id for the fake provider, even when CHAT_MODEL_ID is set', async () => {
    env.value = { CHAT_PROVIDER: 'fake', CHAT_MODEL_ID: 'claude-haiku-5-5' };
    expect((await getAssistantDeps()).modelId).toBe(FAKE_MODEL_ID);
  });
});
