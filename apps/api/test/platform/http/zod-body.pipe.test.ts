import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ZodBodyPipe } from '../../../src/platform/http/zod-body.pipe.js';

const pipe = new ZodBodyPipe(z.strictObject({ text: z.string().max(5) }));

describe('ZodBodyPipe', () => {
  it('returns the parsed body when it matches', () => {
    expect(pipe.transform({ text: 'hi' })).toStrictEqual({ text: 'hi' });
  });

  it.each([
    ['an unknown field', { text: 'hi', extra: 1 }],
    ['a missing field', {}],
    ['a too-long value', { text: 'toolong' }],
    ['no body', undefined],
  ])('rejects %s with invalid_body and no detail', (_case, body) => {
    try {
      pipe.transform(body);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toStrictEqual({ error: 'invalid_body' });
    }
  });
});
