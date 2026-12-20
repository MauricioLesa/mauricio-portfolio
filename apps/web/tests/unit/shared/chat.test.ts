import { describe, expect, it } from 'vitest';
import { ChatRequest } from '@/shared/chat';

// T057: the request body of POST /api/chat (contracts/http-api.md).
describe('ChatRequest', () => {
  it('trims the message', () => {
    expect(ChatRequest.parse({ message: '  What has he built?  ' })).toEqual({ message: 'What has he built?' });
  });

  it('requires 1 to 1,000 characters after trimming', () => {
    expect(ChatRequest.safeParse({ message: '   ' }).success).toBe(false);
    expect(ChatRequest.safeParse({ message: 'a'.repeat(1000) }).success).toBe(true);
    expect(ChatRequest.safeParse({ message: 'a'.repeat(1001) }).success).toBe(false);
    expect(ChatRequest.safeParse({ message: ` ${'a'.repeat(1000)} ` }).success).toBe(true);
    expect(ChatRequest.safeParse({}).success).toBe(false);
  });

  it('accepts an optional UUID conversationId and rejects anything else', () => {
    const id = '7d2f1c9e-3b4a-4c5d-8e6f-0a1b2c3d4e5f';
    expect(ChatRequest.parse({ message: 'Hi', conversationId: id })).toEqual({ message: 'Hi', conversationId: id });
    expect(ChatRequest.safeParse({ message: 'Hi', conversationId: 'conv-1' }).success).toBe(false);
  });

  it('rejects extra fields', () => {
    expect(ChatRequest.safeParse({ message: 'Hi', role: 'system' }).success).toBe(false);
  });
});
