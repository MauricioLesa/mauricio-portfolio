import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ZodQueryPipe } from '../../../src/platform/http/zod-query.pipe.js';

const pipe = new ZodQueryPipe(z.strictObject({ returnTo: z.string().max(5).optional() }));

describe('ZodQueryPipe', () => {
  it('returns the parsed query when it matches', () => {
    expect(pipe.transform({ returnTo: '/a' })).toStrictEqual({ returnTo: '/a' });
    expect(pipe.transform({})).toStrictEqual({});
  });

  it.each([
    ['an unknown parameter', { returnTo: '/a', extra: 'x' }],
    ['a repeated parameter', { returnTo: ['/a', '/b'] }],
    ['a too-long value', { returnTo: '/admin' }],
  ])('rejects %s with invalid_query and no detail', (_case, query) => {
    try {
      pipe.transform(query);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toStrictEqual({ error: 'invalid_query' });
    }
  });
});
