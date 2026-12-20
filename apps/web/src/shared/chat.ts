import { z } from './zod';

// T064: the chat request and the SSE event types, shared by the route, chat() and the browser
// client. No server imports here, so client components can use it.
//
// These are the events the assistant sends today. contracts/http-api.md adds conversationId and
// remainingMessages to `meta`, and citations, truncated and firstToken to `done`; those come with
// conversations and citations (epic us3-assistant-full).

export const ChatRequest = z.strictObject({
  message: z.string().trim().min(1, 'Message is empty').max(1000, 'Message is too long'),
  conversationId: z.uuid().optional(),
});

export type ChatRequest = z.infer<typeof ChatRequest>;

export interface ChatStep {
  round: number;
  tool: string;
  input: unknown;
  isError: boolean;
  latencyMs: number;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface TurnTrace {
  turnId: string;
  model: string;
  steps: ChatStep[];
  rounds: number;
  modelCalls: number;
  usage: ChatUsage;
  costUsd: number;
  pricingVersion: string;
  latencyMs: { total: number; model: number; tools: number };
}

export type ChatOutcome = 'answered' | 'refused' | 'blocked' | 'incomplete';

export type ChatEvent =
  | { type: 'meta'; turnId: string }
  // A step streams as soon as the tool returns; its latency is reported once, in the done trace.
  | ({ type: 'step' } & Omit<ChatStep, 'latencyMs'>)
  | { type: 'delta'; text: string }
  | { type: 'done'; outcome: ChatOutcome; answer: string; trace: TurnTrace }
  // contracts/http-api.md also lists 'provider_timeout'; it comes with the 15 s timeout event (T075).
  | { type: 'error'; code: 'provider_error'; message: string; retryable: boolean };
